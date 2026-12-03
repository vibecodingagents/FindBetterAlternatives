import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { actors, publishedCategory, readySoftware } from "../helpers/fixtures";
import { toCsv } from "~/lib/import/csv";
import {
  approveJob,
  commitAll,
  commitBatch,
  createImportJob,
  errorReportCsv,
  getJob,
  listRows,
  plannedCategories,
} from "~/lib/import/jobs";
import { createRecord, getRecord } from "~/lib/content/store";
import { ForbiddenError } from "~/lib/auth/permissions";
import { ValidationError, WorkflowError } from "~/lib/errors";
import { getSoftwareBySlug, searchSoftware } from "~/lib/public/content";

let t: TestDb;
let a: Awaited<ReturnType<typeof actors>>;
beforeEach(async () => {
  t = await createTestDb();
  a = await actors(t.db);
});
afterEach(async () => {
  await t.dispose();
});

const HEADER = ["name", "slug", "category", "official_url", "tagline", "source_url"];
const product = (i: number) => [
  `Product ${i}`,
  `product-${i}`,
  i % 2 ? "Note-taking" : "Project management",
  `https://product-${i}.example.com/`,
  `Tagline ${i}`,
  `https://product-${i}.example.com/about`,
];
const file = (rows: string[][], name = "upload.csv") => ({
  name,
  bytes: new TextEncoder().encode(toCsv([HEADER, ...rows])),
});
const count = async (sql: string) => (await t.db.prepare(sql).first<{ n: number }>())?.n ?? 0;

/** 100 new rows, 8 repeats of earlier rows and 3 invalid URLs, interleaved. */
function mixedRows() {
  const rows: string[][] = [];
  for (let i = 1; i <= 100; i++) {
    rows.push(product(i));
    if (i % 12 === 0) rows.push(product(i - 1)); // 8 repeats (i = 12…96)
    if (i % 40 === 0 || i === 1) rows.push([`Broken ${i}`, "", "", "ftp://broken.example.com", "", ""]); // 3 invalid
  }
  return rows;
}

describe("bulk CSV import", () => {
  it("classifies a mixed file accurately and commits only new rows as drafts", async () => {
    const { jobId } = await createImportJob(t.db, file(mixedRows()), a.editor);
    const job = await getJob(t.db, jobId);
    expect(job).toMatchObject({
      status: "previewed",
      total_rows: 111,
      new_rows: 100,
      duplicate_rows: 8,
      invalid_rows: 3,
      conflict_rows: 0,
    });
    expect(await count("SELECT COUNT(*) AS n FROM software")).toBe(0); // dry run creates nothing
    expect(await plannedCategories(t.db, jobId)).toEqual(expect.arrayContaining(["Note-taking", "Project management"]));

    await expect(commitBatch(t.db, jobId, a.editor)).rejects.toThrow(WorkflowError); // must approve first
    await approveJob(t.db, jobId, a.editor);
    const first = await commitBatch(t.db, jobId, a.editor);
    expect(first).toMatchObject({ committed: 50, remaining: 50, status: "committing" });
    const done = await commitAll(t.db, jobId, a.editor);
    expect(done.status).toBe("completed");

    expect(await count("SELECT COUNT(*) AS n FROM software")).toBe(100);
    expect(await count("SELECT COUNT(*) AS n FROM software WHERE status <> 'draft'")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM software WHERE needs_verification = 1")).toBe(100);
    expect(await count(`SELECT COUNT(*) AS n FROM software WHERE import_job_id = ${jobId}`)).toBe(100);
    expect(await count("SELECT COUNT(*) AS n FROM software_fts")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM categories WHERE status = 'draft'")).toBe(2);
    expect(await count("SELECT COUNT(*) AS n FROM revisions WHERE entity_type = 'software'")).toBe(100);
    expect(await count("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'software.import'")).toBe(100);
    expect((await getJob(t.db, jobId))?.committed_rows).toBe(100);
    // Drafts are not public or searchable.
    expect(await getSoftwareBySlug(t.db, "product-1")).toBeNull();
    expect(await searchSoftware(t.db, "Product")).toEqual([]);
  });

  it("re-importing the same file creates zero extra records", async () => {
    const f = file(mixedRows());
    const one = await createImportJob(t.db, f, a.editor);
    await approveJob(t.db, one.jobId, a.editor);
    await commitAll(t.db, one.jobId, a.editor);
    const two = await createImportJob(t.db, f, a.editor);
    const job = await getJob(t.db, two.jobId);
    expect(job).toMatchObject({ new_rows: 0, duplicate_rows: 108, invalid_rows: 3 });
    expect(JSON.parse(job?.warnings ?? "[]")).toContain(`This exact file was uploaded before (import #${one.jobId}).`);
    await approveJob(t.db, two.jobId, a.editor);
    const r = await commitAll(t.db, two.jobId, a.editor);
    expect(r).toMatchObject({ committed: 0, status: "completed" });
    expect(await count("SELECT COUNT(*) AS n FROM software")).toBe(100);
  });

  it("never silently overwrites curated records: changes are conflicts with a field-level diff", async () => {
    const cat = await publishedCategory(t.db, a);
    const curated = readySoftware("product-1", cat);
    const id = await createRecord(
      t.db,
      "software",
      {
        ...curated.values,
        official_url: "https://product-1.example.com/",
        domain_normalized: "product-1.example.com",
        tagline: "Curated tagline",
      },
      a.editor,
      curated.rel,
    );
    const before = await getRecord(t.db, "software", id);
    const { jobId } = await createImportJob(t.db, file([product(1), product(2)]), a.editor);
    const { rows } = await listRows(t.db, jobId, { classification: "conflict" });
    expect(rows).toHaveLength(1);
    const msgs = JSON.parse(rows[0]?.messages ?? "[]") as { field: string; current: string; incoming: string }[];
    expect(msgs).toContainEqual(
      expect.objectContaining({ field: "tagline", current: "Curated tagline", incoming: "Tagline 1" }),
    );
    await approveJob(t.db, jobId, a.editor);
    await commitAll(t.db, jobId, a.editor);
    const after = await getRecord(t.db, "software", id);
    expect(after).toEqual(before);
    expect(await count("SELECT COUNT(*) AS n FROM software")).toBe(2);
  });

  it("flags ambiguous collisions (same website, different name) and in-file collisions as conflicts", async () => {
    const rows = [
      product(1),
      ["Totally Different", "totally-different", "", "https://product-1.example.com/", "", ""],
      ["Product 3", "product-three", "", "https://other.example.com/", "", ""],
      product(3),
    ];
    const { jobId } = await createImportJob(t.db, file(rows), a.editor);
    const job = await getJob(t.db, jobId);
    expect(job).toMatchObject({ new_rows: 2, conflict_rows: 2 });
  });

  it("produces a downloadable error report with original line numbers", async () => {
    const rows = [product(1), ["Bad URL", "", "", "javascript:alert(1)", "", ""], ["", "no-name", "", "", "", ""]];
    const { jobId } = await createImportJob(t.db, file(rows), a.editor);
    const report = await errorReportCsv(t.db, jobId);
    const lines = report.trim().split("\r\n");
    expect(lines[0]).toBe(
      "line,result,field,problem,existing_value,csv_value,name,slug,category,official_url,tagline,source_url",
    );
    expect(lines.some((l) => l.startsWith("3,invalid,official_url,"))).toBe(true);
    expect(lines.some((l) => l.startsWith("4,invalid,name,Name is required."))).toBe(true);
  });

  it("rejects bad files outright", async () => {
    const bytes = (s: string) => ({ name: "x.csv", bytes: new TextEncoder().encode(s) });
    await expect(createImportJob(t.db, bytes("slug\nabc\n"), a.editor)).rejects.toThrow(ValidationError);
    await expect(createImportJob(t.db, bytes("name\n"), a.editor)).rejects.toThrow(/no data rows/);
    await expect(
      createImportJob(t.db, { name: "x.csv", bytes: new Uint8Array([0x6e, 0xff]) }, a.editor),
    ).rejects.toThrow(/UTF-8/);
    const tooMany = Array.from({ length: 501 }, (_, i) => product(i));
    await expect(createImportJob(t.db, file(tooMany), a.editor)).rejects.toThrow(/limit is 500/);
  });

  it("enforces roles: viewers and monetization staff cannot import", async () => {
    await expect(createImportJob(t.db, file([product(1)]), a.viewer)).rejects.toThrow(ForbiddenError);
    await expect(createImportJob(t.db, file([product(1)]), a.monetization)).rejects.toThrow(ForbiddenError);
    const { jobId } = await createImportJob(t.db, file([product(1)]), a.editor);
    await expect(approveJob(t.db, jobId, a.viewer)).rejects.toThrow(ForbiddenError);
  });

  it(
    "imports 500 rows in bounded batches, and parallel or repeated batches never duplicate a record",
    { timeout: 90_000 },
    async () => {
      const rows = Array.from({ length: 500 }, (_, i) => product(i + 1));
      const { jobId } = await createImportJob(t.db, file(rows), a.editor);
      expect((await getJob(t.db, jobId))?.new_rows).toBe(500);
      await approveJob(t.db, jobId, a.editor);
      // Two requests for the same batch at once: one wins, the other aborts atomically.
      const results = await Promise.allSettled([
        commitBatch(t.db, jobId, a.editor),
        commitBatch(t.db, jobId, a.editor),
      ]);
      const ok = results.filter((r) => r.status === "fulfilled");
      expect(ok.length).toBeGreaterThanOrEqual(1);
      let batches = 0;
      for (;;) {
        const r = await commitBatch(t.db, jobId, a.editor);
        batches++;
        expect(r.committed).toBeLessThanOrEqual(50);
        if (r.status === "completed") break;
      }
      expect(batches).toBeLessThanOrEqual(10);
      expect(await count("SELECT COUNT(*) AS n FROM software")).toBe(500);
      expect(await count("SELECT COUNT(DISTINCT slug) AS n FROM software")).toBe(500);
      expect(await getJob(t.db, jobId)).toMatchObject({ status: "completed", committed_rows: 500 });
    },
  );

  it("re-checks at commit time: a record created after the preview is not duplicated", async () => {
    const { jobId } = await createImportJob(t.db, file([product(1), product(2)]), a.editor);
    const cat = await publishedCategory(t.db, a);
    const manual = readySoftware("product-2", cat);
    await createRecord(t.db, "software", manual.values, a.editor, manual.rel);
    await approveJob(t.db, jobId, a.editor);
    const r = await commitAll(t.db, jobId, a.editor);
    expect(r).toMatchObject({ committed: 1, skipped: 1, status: "completed" });
    expect(await count("SELECT COUNT(*) AS n FROM software WHERE slug = 'product-2'")).toBe(1);
  });

  it("imports the launch seed file as 100 unpublished drafts", async () => {
    const bytes = new Uint8Array(readFileSync("data/seed-products.csv"));
    const { jobId } = await createImportJob(t.db, { name: "seed-products.csv", bytes }, a.editor);
    const job = await getJob(t.db, jobId);
    expect(job).toMatchObject({ total_rows: 100, new_rows: 100, invalid_rows: 0, conflict_rows: 0, duplicate_rows: 0 });
    await approveJob(t.db, jobId, a.editor);
    await commitAll(t.db, jobId, a.editor);
    expect(await count("SELECT COUNT(*) AS n FROM software WHERE status = 'draft'")).toBe(100);
    expect(await count("SELECT COUNT(*) AS n FROM software WHERE status = 'published'")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM software WHERE price_text IS NOT NULL")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM affiliate_links")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM software WHERE official_url IS NULL")).toBe(50);
    expect(await count("SELECT COUNT(*) AS n FROM categories WHERE status = 'draft'")).toBe(16);
  });
});
