import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { actors, publishThrough, publishedCategory, readySoftware } from "../helpers/fixtures";
import { createRecord, getRecord, setSoftwareCategory, softDeleteRecord } from "~/lib/content/store";
import { WorkflowError } from "~/lib/errors";
import { ForbiddenError } from "~/lib/auth/permissions";
import { listCategories, relatedCategories } from "~/lib/public/content";

let t: TestDb;
let a: Awaited<ReturnType<typeof actors>>;
const version = async (type: "software" | "category", id: number) =>
  Number((await getRecord(t.db, type, id))?.["version"]);
const catsOf = async (id: number) =>
  (
    await t.db
      .prepare("SELECT category_id FROM software_categories WHERE software_id = ? ORDER BY category_id")
      .bind(id)
      .all<{ category_id: number }>()
  ).results.map((r) => r.category_id);

beforeAll(async () => {
  t = await createTestDb();
  a = await actors(t.db);
});
afterAll(() => t.dispose());

describe("moving products between categories", () => {
  it("move replaces the primary category, keeps other extra categories and is audited", async () => {
    const oldCat = await publishedCategory(t.db, a, "old-cat");
    const extra = await publishedCategory(t.db, a, "extra-cat");
    const target = await publishedCategory(t.db, a, "target-cat");
    const s = readySoftware("movable", oldCat);
    const id = await createRecord(t.db, "software", s.values, a.editor, { categoryIds: [oldCat, extra] });
    await publishThrough(t.db, "software", id, a);

    expect(await setSoftwareCategory(t.db, id, await version("software", id), target, "move", a.publisher)).toBe(
      "moved",
    );
    expect((await getRecord(t.db, "software", id))?.["primary_category_id"]).toBe(target);
    expect(await catsOf(id)).toEqual([extra, target].sort((x, y) => x - y));
    const audit = await t.db
      .prepare("SELECT action FROM audit_logs WHERE entity_type = 'software' AND entity_id = ? ORDER BY id DESC")
      .bind(id)
      .first<{ action: string }>();
    expect(audit?.action).toBe("software.category_move");

    // Public category pages follow the move.
    const counts = new Map((await listCategories(t.db)).map((c) => [c.slug, c.software_count]));
    expect(counts.get("target-cat")).toBe(1);
    expect(counts.get("old-cat")).toBe(0);

    // Moving again to the same category changes nothing.
    const v = await version("software", id);
    expect(await setSoftwareCategory(t.db, id, v, target, "move", a.publisher)).toBe("unchanged");
    expect(await version("software", id)).toBe(v);
  });

  it("add keeps the primary category and adds an extra one", async () => {
    const main = await publishedCategory(t.db, a, "main-cat");
    const second = await publishedCategory(t.db, a, "second-cat");
    const s = readySoftware("addable", main);
    const id = await createRecord(t.db, "software", s.values, a.editor, s.rel);
    expect(await setSoftwareCategory(t.db, id, await version("software", id), second, "add", a.editor)).toBe("added");
    expect((await getRecord(t.db, "software", id))?.["primary_category_id"]).toBe(main);
    expect(await catsOf(id)).toEqual([main, second].sort((x, y) => x - y));
    expect(await setSoftwareCategory(t.db, id, await version("software", id), second, "add", a.editor)).toBe(
      "unchanged",
    );
  });

  it("a live product cannot go into an unpublished category, and editors cannot change live products", async () => {
    const live = await publishedCategory(t.db, a, "live-cat");
    const draftCat = await createRecord(
      t.db,
      "category",
      { name: "Draft cat", slug: "draft-cat", description: "x", intro_blocks: "[]", sort_order: 0, noindex: 0 },
      a.editor,
    );
    const s = readySoftware("liveone", live);
    const id = await createRecord(t.db, "software", s.values, a.editor, s.rel);
    await publishThrough(t.db, "software", id, a);
    await expect(
      setSoftwareCategory(t.db, id, await version("software", id), draftCat, "move", a.publisher),
    ).rejects.toBeInstanceOf(WorkflowError);
    const other = await publishedCategory(t.db, a, "other-live-cat");
    await expect(
      setSoftwareCategory(t.db, id, await version("software", id), other, "move", a.editor),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("deleting a category", () => {
  it("is refused while products still use it, and allowed once they have moved", async () => {
    const doomed = await publishedCategory(t.db, a, "doomed-cat");
    const keep = await publishedCategory(t.db, a, "keep-cat");
    const s = readySoftware("stayer", doomed);
    const id = await createRecord(t.db, "software", s.values, a.editor, s.rel);
    await expect(
      softDeleteRecord(t.db, "category", doomed, await version("category", doomed), a.admin),
    ).rejects.toThrow(/still in this category/);
    await setSoftwareCategory(t.db, id, await version("software", id), keep, "move", a.editor);
    await softDeleteRecord(t.db, "category", doomed, await version("category", doomed), a.admin);
    expect((await getRecord(t.db, "category", doomed))?.["deleted_at"]).toBeTruthy();
  });
});

describe("related categories", () => {
  it("ranks categories that share products first, then fills with the largest others", async () => {
    const home = await publishedCategory(t.db, a, "rel-home");
    const sharing = await publishedCategory(t.db, a, "rel-sharing");
    const big = await publishedCategory(t.db, a, "rel-big");
    await publishedCategory(t.db, a, "rel-empty");
    const s1 = readySoftware("relone", home);
    const id1 = await createRecord(t.db, "software", s1.values, a.editor, { categoryIds: [home, sharing] });
    await publishThrough(t.db, "software", id1, a);
    for (const slug of ["relbig1", "relbig2"]) {
      const s = readySoftware(slug, big);
      await publishThrough(t.db, "software", await createRecord(t.db, "software", s.values, a.editor, s.rel), a);
    }
    const related = await relatedCategories(t.db, home, 10);
    expect(related[0]?.slug).toBe("rel-sharing");
    expect(related.map((r) => r.slug)).toContain("rel-big");
    // Never itself, never an empty category.
    expect(related.map((r) => r.slug)).not.toContain("rel-home");
    expect(related.map((r) => r.slug)).not.toContain("rel-empty");
  });
});
