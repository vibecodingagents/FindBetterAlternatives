import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { actors, publishThrough, publishedCategory, readySoftware } from "../helpers/fixtures";
import {
  createRecord,
  getRecord,
  listRevisions,
  restoreRecord,
  rollbackRecord,
  softDeleteRecord,
  statusCounts,
  transitionRecord,
  updateRecord,
} from "~/lib/content/store";
import { ConflictError, ValidationError, WorkflowError } from "~/lib/errors";
import { ForbiddenError } from "~/lib/auth/permissions";
import {
  getSoftwareBySlug,
  listSoftwareCards,
  searchSoftware,
  sitemapEntries,
  getCategoryBySlug,
  getPage,
  alternativesFor,
} from "~/lib/public/content";
import { findRedirect } from "~/lib/redirects";
import { saveAlternative, setAlternativeStatus } from "~/lib/content/alternatives";
import { canonicalizeComparison } from "~/lib/content/comparisons";

let t: TestDb;
let a: Awaited<ReturnType<typeof actors>>;
let catId: number;
const v = async (type: "software" | "category" | "comparison" | "page", id: number) =>
  Number((await getRecord(t.db, type, id))?.["version"]);

beforeAll(async () => {
  t = await createTestDb();
  a = await actors(t.db);
  catId = await publishedCategory(t.db, a);
});
afterAll(() => t.dispose());

describe("draft → review → publish", () => {
  it("new records are drafts and invisible to the public, search and sitemap", async () => {
    const s = readySoftware("draftly", catId);
    const id = await createRecord(t.db, "software", s.values, a.editor, s.rel);
    expect((await getRecord(t.db, "software", id))?.["status"]).toBe("draft");
    expect(await getSoftwareBySlug(t.db, "draftly")).toBeNull();
    expect(await searchSoftware(t.db, "draftly")).toEqual([]);
    expect((await sitemapEntries(t.db)).some((e) => e.path.includes("draftly"))).toBe(false);
    // Preview mode (admin only) can see it.
    expect((await getSoftwareBySlug(t.db, "draftly", true))?.name).toBe("Draftly");
  });

  it("publishing makes the profile public, searchable, listed in its category and in the sitemap", async () => {
    const s = readySoftware("notely", catId);
    const id = await createRecord(t.db, "software", s.values, a.editor, s.rel);
    await publishThrough(t.db, "software", id, a);
    expect((await getSoftwareBySlug(t.db, "notely"))?.status).toBe("published");
    expect((await searchSoftware(t.db, "note")).map((r) => r.slug)).toContain("notely");
    expect((await listSoftwareCards(t.db, { categoryId: catId })).rows.map((r) => r.slug)).toContain("notely");
    expect((await sitemapEntries(t.db)).map((e) => e.path)).toContain("/software/notely/");

    // Publish is idempotent.
    expect(await transitionRecord(t.db, "software", id, await v("software", id), "publish", a.publisher)).toBe(
      "published",
    );

    // Unpublish hides it everywhere again.
    await transitionRecord(t.db, "software", id, await v("software", id), "unpublish", a.publisher);
    expect(await getSoftwareBySlug(t.db, "notely")).toBeNull();
    expect(await searchSoftware(t.db, "notely")).toEqual([]);
    expect((await sitemapEntries(t.db)).map((e) => e.path)).not.toContain("/software/notely/");
  });

  it("blocks approval until the editorial minimum is met", async () => {
    const id = await createRecord(
      t.db,
      "software",
      { name: "Thin", slug: "thin", name_normalized: "thin", body_blocks: "[]" },
      a.editor,
    );
    await transitionRecord(t.db, "software", id, 1, "submit", a.editor);
    const err = await transitionRecord(t.db, "software", id, 2, "approve", a.reviewer).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WorkflowError);
    expect(String(err)).toMatch(/summary.*official website.*last-verified/s);
  });

  it("requires the primary category to be published before the profile", async () => {
    const draftCat = await createRecord(
      t.db,
      "category",
      { name: "Draft cat", slug: "draft-cat", description: "x", intro_blocks: "[]" },
      a.editor,
    );
    const s = readySoftware("orphan", draftCat);
    const id = await createRecord(t.db, "software", s.values, a.editor, s.rel);
    await transitionRecord(t.db, "software", id, 1, "submit", a.editor);
    await transitionRecord(t.db, "software", id, 2, "approve", a.reviewer);
    await expect(transitionRecord(t.db, "software", id, 3, "publish", a.publisher)).rejects.toThrow(/category first/);
  });
});

describe("permissions", () => {
  it("editors cannot approve or publish; viewers and monetization managers cannot edit content", async () => {
    const s = readySoftware("permtest", catId);
    const id = await createRecord(t.db, "software", s.values, a.editor, s.rel);
    await expect(createRecord(t.db, "software", readySoftware("x1", catId).values, a.viewer)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(
      createRecord(t.db, "software", readySoftware("x2", catId).values, a.monetization),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await transitionRecord(t.db, "software", id, 1, "submit", a.editor);
    await expect(transitionRecord(t.db, "software", id, 2, "approve", a.editor)).rejects.toThrow(/role cannot/);
    await transitionRecord(t.db, "software", id, 2, "approve", a.reviewer);
    await expect(transitionRecord(t.db, "software", id, 3, "publish", a.reviewer)).rejects.toThrow(/role cannot/);
  });

  it("editors cannot change live content (it would bypass review)", async () => {
    const s = readySoftware("liveone", catId);
    const id = await createRecord(t.db, "software", s.values, a.editor, s.rel);
    await publishThrough(t.db, "software", id, a);
    await expect(
      updateRecord(t.db, "software", id, await v("software", id), { tagline: "sneaky" }, a.editor),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await updateRecord(t.db, "software", id, await v("software", id), { tagline: "fixed by publisher" }, a.publisher);
    expect((await getSoftwareBySlug(t.db, "liveone"))?.tagline).toBe("fixed by publisher");
  });
});

describe("concurrency, revisions and rollback", () => {
  it("a stale version is rejected and changes nothing (including relations)", async () => {
    const s = readySoftware("racey", catId);
    const id = await createRecord(t.db, "software", s.values, a.editor, s.rel);
    await updateRecord(t.db, "software", id, 1, { tagline: "first editor" }, a.editor);
    const otherCat = await createRecord(
      t.db,
      "category",
      { name: "Other", slug: "other", description: "x", intro_blocks: "[]" },
      a.editor,
    );
    await expect(
      updateRecord(t.db, "software", id, 1, { tagline: "second editor" }, a.editor, { categoryIds: [otherCat] }),
    ).rejects.toBeInstanceOf(ConflictError);
    const rec = await getRecord(t.db, "software", id);
    expect(rec?.["tagline"]).toBe("first editor");
    const cats = await t.db
      .prepare("SELECT category_id FROM software_categories WHERE software_id = ?")
      .bind(id)
      .all<{ category_id: number }>();
    expect(cats.results.map((r) => r.category_id)).toEqual([catId]);
    expect((await listRevisions(t.db, "software", id)).map((r) => r.version)).toEqual([2, 1]);
  });

  it("two simultaneous saves of the same version: exactly one wins, enforced inside the database batch", async () => {
    const s = readySoftware("simul", catId);
    const id = await createRecord(t.db, "software", s.values, a.editor, s.rel);
    const results = await Promise.allSettled([
      updateRecord(t.db, "software", id, 1, { tagline: "A" }, a.editor),
      updateRecord(t.db, "software", id, 1, { tagline: "B" }, a.editor),
      updateRecord(t.db, "software", id, 1, { tagline: "C" }, a.editor),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (const r of results.filter((x) => x.status === "rejected"))
      expect((r as PromiseRejectedResult).reason).toBeInstanceOf(ConflictError);
    expect((await listRevisions(t.db, "software", id)).map((r) => r.version)).toEqual([2, 1]);
    const audits = await t.db
      .prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE entity_id = ? AND action = 'software.update'")
      .bind(id)
      .first<{ n: number }>();
    expect(audits?.n).toBe(1);
  });

  it("rolls back content to an earlier revision as a new version", async () => {
    const s = readySoftware("rolly", catId);
    const id = await createRecord(t.db, "software", s.values, a.editor, s.rel);
    await updateRecord(t.db, "software", id, 1, { tagline: "bad edit" }, a.editor);
    const revs = await listRevisions(t.db, "software", id);
    const v1 = revs.find((r) => r.version === 1);
    expect(JSON.parse(v1?.snapshot ?? "{}")["category_ids"]).toEqual([catId]);
    await rollbackRecord(t.db, "software", id, v1?.id ?? 0, 2, a.editor);
    const rec = await getRecord(t.db, "software", id);
    expect(rec?.["tagline"]).toBe("rolly tagline");
    expect(rec?.["version"]).toBe(3);
  });

  it("writes an audit entry for each mutation", async () => {
    const s = readySoftware("audited", catId);
    const id = await createRecord(t.db, "software", s.values, a.editor, s.rel);
    await transitionRecord(t.db, "software", id, 1, "submit", a.editor);
    const actions = (
      await t.db
        .prepare("SELECT action FROM audit_logs WHERE entity_type = 'software' AND entity_id = ? ORDER BY id")
        .bind(id)
        .all<{ action: string }>()
    ).results.map((r) => r.action);
    expect(actions).toEqual(["software.create", "software.submit"]);
  });
});

describe("slugs, deletion and recovery", () => {
  it("rejects duplicate slugs with a field error", async () => {
    const s = readySoftware("dupe", catId);
    await createRecord(t.db, "software", s.values, a.editor, s.rel);
    const err = await createRecord(t.db, "software", s.values, a.editor, s.rel).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ValidationError);
    expect((err as ValidationError).fieldErrors["slug"]).toMatch(/already used/);
  });

  it("changing the slug of a published record creates 301 redirects for every public URL", async () => {
    const s = readySoftware("oldname", catId);
    const id = await createRecord(t.db, "software", s.values, a.editor, s.rel);
    await publishThrough(t.db, "software", id, a);
    await updateRecord(t.db, "software", id, await v("software", id), { slug: "newname" }, a.publisher);
    expect((await findRedirect(t.db, "/software/oldname/"))?.to_path).toBe("/software/newname/");
    expect((await findRedirect(t.db, "/alternatives/oldname/"))?.to_path).toBe("/alternatives/newname/");
    // A second rename collapses the chain.
    await updateRecord(t.db, "software", id, await v("software", id), { slug: "newest" }, a.publisher);
    expect((await findRedirect(t.db, "/software/oldname/"))?.to_path).toBe("/software/newest/");
  });

  it("soft delete hides a live record; restore brings it back as a draft (admin only)", async () => {
    const s = readySoftware("trashy", catId);
    const id = await createRecord(t.db, "software", s.values, a.editor, s.rel);
    await publishThrough(t.db, "software", id, a);
    await expect(softDeleteRecord(t.db, "software", id, await v("software", id), a.editor)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await softDeleteRecord(t.db, "software", id, await v("software", id), a.publisher);
    expect(await getSoftwareBySlug(t.db, "trashy")).toBeNull();
    expect(await searchSoftware(t.db, "trashy")).toEqual([]);
    await expect(restoreRecord(t.db, "software", id, a.publisher)).rejects.toBeInstanceOf(ForbiddenError);
    await restoreRecord(t.db, "software", id, a.admin);
    expect((await getRecord(t.db, "software", id))?.["status"]).toBe("draft");
  });
});

describe("other content types without code changes", () => {
  it("creates and publishes a guide page and a category through the CMS", async () => {
    const id = await createRecord(
      t.db,
      "page",
      {
        template: "guide",
        slug: "migrate-notes",
        title: "Migrating notes",
        body_blocks: JSON.stringify([{ type: "rich_text", markdown: "Hello" }]),
        noindex: 0,
      },
      a.editor,
    );
    expect(await getPage(t.db, "guide", "migrate-notes")).toBeNull();
    await publishThrough(t.db, "page", id, a);
    expect((await getPage(t.db, "guide", "migrate-notes"))?.title).toBe("Migrating notes");
    expect((await sitemapEntries(t.db)).map((e) => e.path)).toContain("/guides/migrate-notes/");
    expect((await getCategoryBySlug(t.db, "note-taking"))?.name).toBe("note-taking");
  });

  it("canonicalises comparisons and only publishes when both products are live", async () => {
    const s1 = readySoftware("zeta", catId);
    const s2 = readySoftware("alpha", catId);
    const z = await createRecord(t.db, "software", s1.values, a.editor, s1.rel);
    const al = await createRecord(t.db, "software", s2.values, a.editor, s2.rel);
    const values = await canonicalizeComparison(t.db, {
      software_a_id: z,
      software_b_id: al,
      title: "Zeta vs Alpha",
      summary: "Summary",
      body_blocks: "[]",
      source_urls: "[]",
      last_verified_at: "2026-12-01T00:00:00.000Z",
      noindex: 0,
    });
    expect(values["slug"]).toBe("alpha-vs-zeta");
    expect(values["software_a_id"]).toBe(al);
    const id = await createRecord(t.db, "comparison", values, a.editor);
    await transitionRecord(t.db, "comparison", id, 1, "submit", a.editor);
    await transitionRecord(t.db, "comparison", id, 2, "approve", a.reviewer);
    await expect(transitionRecord(t.db, "comparison", id, 3, "publish", a.publisher)).rejects.toThrow(/Both products/);
    await publishThrough(t.db, "software", z, a);
    await publishThrough(t.db, "software", al, a);
    await transitionRecord(t.db, "comparison", id, 3, "publish", a.publisher);
    expect((await sitemapEntries(t.db)).map((e) => e.path)).toContain("/compare/alpha-vs-zeta/");
  });

  it("alternatives require rationale and only published relationships appear publicly", async () => {
    const src = await createRecord(t.db, "software", readySoftware("source", catId).values, a.editor);
    const cand = await createRecord(t.db, "software", readySoftware("candidate", catId).values, a.editor);
    await publishThrough(t.db, "software", src, a);
    await publishThrough(t.db, "software", cand, a);
    await expect(
      saveAlternative(
        t.db,
        { sourceId: src, candidateId: cand, rank: 1, bestFor: "", rationale: "short", tradeoffs: "" },
        a.editor,
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    await saveAlternative(
      t.db,
      {
        sourceId: src,
        candidateId: cand,
        rank: 1,
        bestFor: "Teams",
        rationale: "Offers the same core editing with offline support.",
        tradeoffs: "",
      },
      a.editor,
    );
    expect(await alternativesFor(t.db, src)).toEqual([]);
    const altId =
      (await t.db.prepare("SELECT id FROM alternatives WHERE source_software_id = ?").bind(src).first<{ id: number }>())
        ?.id ?? 0;
    await expect(setAlternativeStatus(t.db, altId, "published", a.editor)).rejects.toBeInstanceOf(ForbiddenError);
    await setAlternativeStatus(t.db, altId, "published", a.publisher);
    expect((await alternativesFor(t.db, src)).map((r) => r.slug)).toEqual(["candidate"]);
    expect((await sitemapEntries(t.db)).map((e) => e.path)).toContain("/alternatives/source/");
  });

  it("reports status counts for the dashboard", async () => {
    const c = await statusCounts(t.db, "software");
    expect(c.total).toBeGreaterThan(5);
    expect(c.published).toBeGreaterThan(0);
    expect(c.draft).toBeGreaterThan(0);
  });
});
