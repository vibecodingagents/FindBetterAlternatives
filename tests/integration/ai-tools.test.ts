import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { actors, publishThrough, publishedCategory, readySoftware } from "../helpers/fixtures";
import { createRecord, getRecord, softDeleteRecord } from "~/lib/content/store";
import { ForbiddenError } from "~/lib/auth/permissions";
import { planAiImport, runAiImport, WORKBOOK } from "~/lib/ai-tools/import";
import {
  categoriesForSoftware,
  getAiCategory,
  getAiRoot,
  listAiCategories,
  listAiCategoryLinks,
  listCategories,
  sitemapEntries,
} from "~/lib/public/content";
import { loadCategoryView } from "~/lib/public/views";

let t: TestDb;
let a: Awaited<ReturnType<typeof actors>>;
let homeCat: number;
const existing = WORKBOOK.tools.filter((x) => x.existing).slice(0, 3);
const existingIds: number[] = [];
const before = new Map<number, Record<string, unknown>>();
const count = async (sql: string) => Number((await t.db.prepare(sql).first<{ n: number }>())?.n);

beforeAll(async () => {
  t = await createTestDb();
  a = await actors(t.db);
  homeCat = await publishedCategory(t.db, a, "productivity");
  // Three of the 53 "existing" tools are on this test site, published in an ordinary category; the other 50 are not.
  for (const e of existing) {
    const s = readySoftware(e.slug, homeCat);
    const id = await createRecord(t.db, "software", s.values, a.editor, s.rel);
    await publishThrough(t.db, "software", id, a);
    existingIds.push(id);
    before.set(id, { ...(await getRecord(t.db, "software", id)) });
  }
  // A new workbook tool that was deleted before (as on production: Tabnine, You.com).
  const binned = WORKBOOK.tools.find((x) => !x.existing && x.slug === "tabnine");
  if (binned) {
    const s = readySoftware(binned.slug, homeCat);
    const id = await createRecord(t.db, "software", s.values, a.editor, s.rel);
    await softDeleteRecord(t.db, "software", id, Number((await getRecord(t.db, "software", id))?.["version"]), a.admin);
  }
});
afterAll(() => t.dispose());

describe("AI Tools workbook import", () => {
  it("needs publish rights", async () => {
    await expect(runAiImport(t.db, a.editor)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("plans 65 categories, 136 new tools, links for the existing ones and skips missing ones", async () => {
    const p = await planAiImport(t.db);
    expect(p.root.action).toBe("create");
    expect(p.counts.create).toBe(64 + 136);
    expect(p.counts.link).toBe(3);
    expect(p.counts.missing).toBe(50);
    expect(p.counts.conflict).toBe(0);
    expect(p.tools.find((x) => x.slug === "tabnine")?.note).toMatch(/recycle bin/);
  });

  it("creates drafts only, in batches, and a second run changes nothing", async () => {
    const first = await runAiImport(t.db, a.publisher, 50);
    expect(first.categoriesCreated).toBe(65);
    expect(first.remaining).toBe(136 + 3 - 50);
    let total = { created: first.toolsCreated, linked: first.toolsLinked };
    let r = first;
    while (r.remaining > 0) {
      r = await runAiImport(t.db, a.publisher, 50);
      total = { created: total.created + r.toolsCreated, linked: total.linked + r.toolsLinked };
    }
    expect(total).toEqual({ created: 136, linked: 3 });

    const sw = await count("SELECT COUNT(*) AS n FROM software WHERE deleted_at IS NULL");
    const cats = await count("SELECT COUNT(*) AS n FROM categories");
    const again = await runAiImport(t.db, a.publisher, 500);
    expect([again.categoriesCreated, again.toolsCreated, again.toolsLinked, again.remaining]).toEqual([0, 0, 0, 0]);
    expect(await count("SELECT COUNT(*) AS n FROM software WHERE deleted_at IS NULL")).toBe(sw);
    expect(await count("SELECT COUNT(*) AS n FROM categories")).toBe(cats);

    // Every AI category and every new tool is an unpublished draft; nothing was published.
    expect(await count("SELECT COUNT(*) AS n FROM categories WHERE status <> 'draft' AND slug <> 'productivity'")).toBe(
      0,
    );
    expect(await count(`SELECT COUNT(*) AS n FROM software WHERE deleted_at IS NULL AND status <> 'draft'`)).toBe(3);
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM software WHERE deleted_at IS NULL AND status = 'draft' AND needs_verification = 1",
      ),
    ).toBe(136);
    // No invented content.
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM software WHERE deleted_at IS NULL AND status = 'draft' AND (summary IS NOT NULL OR tagline IS NOT NULL OR price_text IS NOT NULL OR price_model <> 'unknown')",
      ),
    ).toBe(0);
    // No duplicate slugs.
    expect(await count("SELECT COUNT(*) - COUNT(DISTINCT slug) AS n FROM categories")).toBe(0);
    expect(await count("SELECT COUNT(*) - COUNT(DISTINCT slug) AS n FROM software WHERE deleted_at IS NULL")).toBe(0);
  });

  it("puts subcategories under AI Tools in workbook order and links multi-category tools to each category", async () => {
    const rows = (
      await t.db
        .prepare(
          "SELECT c.name, c.slug, c.sort_order FROM categories c JOIN categories r ON r.id = c.parent_id WHERE r.slug = 'ai-tools' ORDER BY c.sort_order",
        )
        .all<{ name: string; slug: string; sort_order: number }>()
    ).results;
    expect(rows.map((r) => r.name)).toEqual(WORKBOOK.categories.map((c) => c.name));
    expect(rows.map((r) => r.slug)).toEqual(WORKBOOK.categories.map((c) => c.slug));
    for (const name of ["Synthesia", "Motion", "ClickUp"]) {
      const tool = WORKBOOK.tools.find((x) => x.name === name);
      if (!tool) throw new Error(name);
      const s = await t.db.prepare("SELECT id FROM software WHERE slug = ?").bind(tool.slug).first<{ id: number }>();
      if (tool.existing && !s) continue; // not on this test site
      expect((await categoriesForSoftware(t.db, Number(s?.id), true)).length).toBeGreaterThanOrEqual(2);
    }
  });

  it("leaves existing tools' content, status and primary category alone and only adds links", async () => {
    for (const id of existingIds) {
      const now = await getRecord(t.db, "software", id);
      const was = before.get(id) ?? {};
      for (const k of [
        "name",
        "slug",
        "tagline",
        "summary",
        "official_url",
        "primary_category_id",
        "status",
        "price_model",
      ])
        expect(now?.[k]).toEqual(was[k]);
      const cats = await categoriesForSoftware(t.db, id, true);
      expect(cats.some((c) => c.id === homeCat)).toBe(true);
      expect(cats.some((c) => c.parent_slug === "ai-tools")).toBe(true);
      // Draft AI categories are not shown publicly on the profile.
      expect((await categoriesForSoftware(t.db, id)).map((c) => c.id)).toEqual([homeCat]);
    }
  });
});

describe("AI Tools visibility", () => {
  it("keeps everything out of public pages and the sitemap while drafts", async () => {
    expect(await getAiRoot(t.db)).toBeNull();
    expect(await listAiCategories(t.db)).toEqual([]);
    expect(await getAiCategory(t.db, WORKBOOK.categories[0]?.slug ?? "")).toBeNull();
    expect((await listAiCategories(t.db, true)).length).toBe(64);
    expect(await listAiCategoryLinks(t.db)).toEqual([]); // no homepage chips while drafts
    expect((await listAiCategoryLinks(t.db, true)).map((c) => c.slug)).toEqual(WORKBOOK.categories.map((c) => c.slug));
    expect((await sitemapEntries(t.db)).some((e) => e.path.startsWith("/ai-tools/"))).toBe(false);
  });

  it("shows a category only when it, the root and all its tools are published; /categories/ lists only the root", async () => {
    const cat = WORKBOOK.categories.find(
      (c) => c.tools.length >= 2 && c.tools.every((s) => !WORKBOOK.tools.find((x) => x.slug === s)?.existing),
    );
    if (!cat) throw new Error("no all-new category");
    await t.db.prepare("UPDATE categories SET status = 'published' WHERE slug IN ('ai-tools', ?)").bind(cat.slug).run();
    const [firstTool, ...rest] = cat.tools;
    await t.db
      .prepare(`UPDATE software SET status = 'published' WHERE slug IN (${rest.map(() => "?").join(",")})`)
      .bind(...rest)
      .run();
    expect(await getAiCategory(t.db, cat.slug)).toBeNull(); // one tool is still a draft
    expect(await getAiRoot(t.db)).toBeNull();

    await t.db.prepare("UPDATE software SET status = 'published' WHERE slug = ?").bind(firstTool).run();
    const page = await getAiCategory(t.db, cat.slug);
    expect(page?.tools.map((x) => x.slug).sort()).toEqual([...cat.tools].sort());
    expect(await getAiRoot(t.db)).not.toBeNull();
    expect((await listAiCategories(t.db)).map((c) => c.slug)).toEqual([cat.slug]);
    expect((await listAiCategoryLinks(t.db)).map((c) => c.slug)).toEqual([cat.slug]);

    // The page uses the ordinary category template data: listing of its tools and other visible AI categories.
    const view = await loadCategoryView(t.db, page as NonNullable<typeof page>, 1, false);
    expect(view.listing.rows.map((r) => r.slug).sort()).toEqual([...cat.tools].sort());
    expect(view.related).toEqual([]); // no other AI category is public yet
    const previewView = await loadCategoryView(t.db, page as NonNullable<typeof page>, 1, true);
    expect(previewView.related.length).toBe(6);
    expect(previewView.related.every((r) => r.parent_slug === "ai-tools")).toBe(true);

    const listed = (await listCategories(t.db)).map((c) => c.slug);
    expect(listed).toContain("ai-tools");
    expect(listed).not.toContain(cat.slug);
    const paths = (await sitemapEntries(t.db)).map((e) => e.path);
    expect(paths).toContain("/ai-tools/");
    expect(paths).toContain(`/ai-tools/${cat.slug}/`);
    expect(paths).not.toContain(`/categories/${cat.slug}/`);
  });
});
