import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { actors } from "../helpers/fixtures";
import { createRecord, getRecord } from "~/lib/content/store";
import { listMedia } from "~/lib/media";
import { countMissingLogos, fetchLogoBatch, type Fetcher } from "~/lib/content/logo-fetch";
import { normalizeDomain, normalizeName } from "~/lib/validation";
import { pngOf } from "../helpers/images";

let t: TestDb;
let a: Awaited<ReturnType<typeof actors>>;
beforeAll(async () => {
  t = await createTestDb();
  a = await actors(t.db);
});
afterAll(async () => {
  await t.dispose();
});

async function draft(slug: string, url: string | null) {
  return createRecord(
    t.db,
    "software",
    {
      name: slug.toUpperCase(),
      slug,
      name_normalized: normalizeName(slug),
      domain_normalized: normalizeDomain(url),
      official_url: url,
      price_model: "unknown",
      platforms: "[]",
    },
    a.editor,
  );
}

const fetcher: Fetcher = async (url) => {
  const pages: Record<string, BodyInit> = {
    "https://one.test/": '<head><link rel="apple-touch-icon" href="/apple.png"></head>',
    "https://one.test/apple.png": pngOf(180) as unknown as BodyInit,
    "https://two.test/": "<head></head>",
  };
  const body = pages[url];
  return body === undefined ? new Response("no", { status: 404 }) : new Response(body);
};

describe("fetch logos batch", () => {
  it("attaches found logos to drafts with a rights note, and reports the rest", async () => {
    const one = await draft("one", "https://one.test/");
    const two = await draft("two", "https://two.test/");
    await draft("nourl", null);
    expect(await countMissingLogos(t.db, true)).toBe(2);

    const r = await fetchLogoBatch(t.db, t.bucket, a.editor, {
      afterId: 0,
      draftsOnly: true,
      fetcher,
      limit: 5,
      today: "2026-12-05",
    });
    expect(r.done).toBe(true);
    expect(r.results.map((x) => [x.slug, x.ok])).toEqual([
      ["one", true],
      ["two", false],
    ]);

    const rec = await getRecord(t.db, "software", one);
    const media = (await listMedia(t.db)).rows.find((m) => m.id === rec?.["logo_media_id"]);
    expect(media).toMatchObject({ mime: "image/png", width: 180, alt_text: "ONE logo" });
    expect(media?.rights_note).toContain("https://one.test/apple.png");
    expect(media?.rights_note).toContain("2026-12-05");
    expect((await getRecord(t.db, "software", two))?.["logo_media_id"]).toBeNull();
    expect(await countMissingLogos(t.db, true)).toBe(1);

    // Viewers cannot attach logos.
    const three = await draft("three", "https://one.test/");
    const denied = await fetchLogoBatch(t.db, t.bucket, a.viewer, { afterId: two, draftsOnly: true, fetcher });
    expect(denied.results).toEqual([expect.objectContaining({ id: three, ok: false })]);
    expect((await getRecord(t.db, "software", three))?.["logo_media_id"]).toBeNull();
  });
});
