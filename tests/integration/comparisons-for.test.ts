import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { actors, publishedCategory, publishThrough, readySoftware } from "../helpers/fixtures";
import { createRecord } from "~/lib/content/store";
import { canonicalizeComparison } from "~/lib/content/comparisons";
import { comparisonsFor } from "~/lib/public/content";

let t: TestDb;
let a: Awaited<ReturnType<typeof actors>>;

beforeAll(async () => {
  t = await createTestDb();
  a = await actors(t.db);
});
afterAll(() => t.dispose());

describe("comparisonsFor", () => {
  it("names the other product from either side, and lists only published comparisons", async () => {
    const cat = await publishedCategory(t.db, a, "cmp-cat");
    const ids: number[] = [];
    for (const slug of ["cmpone", "cmptwo", "cmpthree"]) {
      const s = readySoftware(slug, cat);
      const id = await createRecord(t.db, "software", s.values, a.editor, s.rel);
      await publishThrough(t.db, "software", id, a);
      ids.push(id);
    }
    const [one, two, three] = ids as [number, number, number];
    const make = async (x: number, y: number, title: string) =>
      createRecord(
        t.db,
        "comparison",
        await canonicalizeComparison(t.db, {
          software_a_id: x,
          software_b_id: y,
          title,
          summary: "Summary",
          body_blocks: "[]",
          source_urls: "[]",
          last_verified_at: "2026-12-01T00:00:00.000Z",
          noindex: 0,
        }),
        a.editor,
      );
    await publishThrough(t.db, "comparison", await make(one, two, "Cmpone vs Cmptwo"), a);
    await make(one, three, "Cmpone vs Cmpthree"); // draft: not listed

    const forOne = await comparisonsFor(t.db, one);
    expect(forOne.map((c) => c.other_slug)).toEqual(["cmptwo"]);
    const forTwo = await comparisonsFor(t.db, two);
    expect(forTwo.map((c) => c.other_slug)).toEqual(["cmpone"]);
    expect(forTwo[0]?.slug).toBe(forOne[0]?.slug);
    expect(await comparisonsFor(t.db, three)).toEqual([]);
  });
});
