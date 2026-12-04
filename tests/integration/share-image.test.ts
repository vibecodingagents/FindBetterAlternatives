import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { actors, publishedCategory, publishThrough, readySoftware } from "../helpers/fixtures";
import { deleteMedia, uploadMedia } from "~/lib/media";
import { createRecord, getRecord, updateRecord } from "~/lib/content/store";
import { canonicalizeComparison } from "~/lib/content/comparisons";
import { assertShareImage, shareImageOptions } from "~/lib/content/share-media";
import { parsePageForm } from "~/lib/content/forms";
import { getCategoryBySlug, getComparisonBySlug, getPage, getSoftwareBySlug } from "~/lib/public/content";
import { recordShareImage, shareImageProblem } from "~/lib/share-image";
import { ValidationError, WorkflowError } from "~/lib/errors";

// A real 1200×630 JPEG (the site's default card) and a 1×1 PNG.
const CARD = new Uint8Array(readFileSync("public/og/default-v1.jpg"));
const TINY = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="),
  (c) => c.charCodeAt(0),
);

let t: TestDb;
let a: Awaited<ReturnType<typeof actors>>;
let cardId: number;
let tinyId: number;
beforeAll(async () => {
  t = await createTestDb();
  a = await actors(t.db);
  cardId = await uploadMedia(
    t.db,
    t.bucket,
    { filename: "share.jpg", bytes: CARD, alt: "Launch week card", rights: "Made in-house" },
    a.editor,
  );
  tinyId = await uploadMedia(
    t.db,
    t.bucket,
    { filename: "dot.png", bytes: TINY, alt: "Dot", rights: "Made in-house" },
    a.editor,
  );
});
afterAll(async () => {
  await t.dispose();
});

describe("share image rules", () => {
  it("accepts wide JPEG/PNG images and explains every refusal", () => {
    expect(shareImageProblem({ mime: "image/jpeg", width: 1200, height: 630 })).toBeNull();
    expect(shareImageProblem({ mime: "image/png", width: 600, height: 315 })).toBeNull();
    expect(shareImageProblem({ mime: "image/webp", width: 1200, height: 630 })).toMatch(/JPEG or PNG/);
    expect(shareImageProblem({ mime: "image/png", width: 400, height: 210 })).toMatch(/at least 600×315/);
    expect(shareImageProblem({ mime: "image/png", width: 1000, height: 1000 })).toMatch(/wide image/);
    expect(shareImageProblem(null)).toMatch(/not found/);
  });

  it("lists only suitable media and refuses unsuitable ids on save", async () => {
    const ids = (await shareImageOptions(t.db)).map((m) => m.id);
    expect(ids).toContain(cardId);
    expect(ids).not.toContain(tinyId);
    await expect(assertShareImage(t.db, cardId)).resolves.toBeUndefined();
    await expect(assertShareImage(t.db, null)).resolves.toBeUndefined();
    for (const bad of [tinyId, 999999]) {
      const err = await assertShareImage(t.db, bad).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ValidationError);
      expect(Object.keys((err as ValidationError).fieldErrors)).toEqual(["og_media_id"]);
    }
  });
});

describe("page share image", () => {
  it("is saved from the page form, shown on the public page and protects the image from deletion", async () => {
    const form = new FormData();
    form.set("template", "page");
    form.set("title", "Launch week");
    form.set("slug", "launch-week");
    form.set("body_blocks", JSON.stringify([{ type: "rich_text", markdown: "Hello" }]));
    form.set("og_media_id", String(cardId));
    const values = parsePageForm(form);
    expect(values["og_media_id"]).toBe(cardId);
    const id = await createRecord(t.db, "page", values, a.editor);
    await publishThrough(t.db, "page", id, a);

    const page = await getPage(t.db, "page", "launch-week");
    if (!page) throw new Error("page not published");
    const share = recordShareImage(page, "https://staging.example.workers.dev");
    expect(share).toMatchObject({ alt: "Launch week card", mime: "image/jpeg", width: 1200, height: 630 });
    expect(share?.url).toMatch(/^https:\/\/staging\.example\.workers\.dev\/media\/\d{4}\/\d{2}\/[\w-]+\.jpg$/);

    await expect(deleteMedia(t.db, cardId, a.editor)).rejects.toBeInstanceOf(WorkflowError);
  });

  it("falls back to the default card when no image is chosen", async () => {
    const form = new FormData();
    form.set("template", "page");
    form.set("title", "No image");
    form.set("body_blocks", JSON.stringify([{ type: "rich_text", markdown: "Hello" }]));
    const values = parsePageForm(form);
    expect(values["og_media_id"]).toBeNull();
    const id = await createRecord(t.db, "page", values, a.editor);
    await publishThrough(t.db, "page", id, a);
    const page = await getPage(t.db, "page", "no-image");
    expect(page && recordShareImage(page, "https://example.com")).toBeNull();
  });
});

describe("software, category and comparison share images", () => {
  it("are saved, shown publicly, checked on every save path and protect the image", async () => {
    const catId = await publishedCategory(t.db, a, "share-cat");
    const one = readySoftware("shareone", catId);
    const two = readySoftware("sharetwo", catId);

    // The store refuses an unsuitable image whichever path saves the record.
    await expect(
      createRecord(t.db, "software", { ...one.values, og_media_id: tinyId }, a.editor, one.rel),
    ).rejects.toBeInstanceOf(ValidationError);

    const s1 = await createRecord(t.db, "software", { ...one.values, og_media_id: cardId }, a.editor, one.rel);
    const s2 = await createRecord(t.db, "software", two.values, a.editor, two.rel);
    await publishThrough(t.db, "software", s1, a);
    await publishThrough(t.db, "software", s2, a);
    const sw = await getSoftwareBySlug(t.db, "shareone");
    expect(sw && recordShareImage(sw, "https://example.com")?.alt).toBe("Launch week card");
    const other = await getSoftwareBySlug(t.db, "sharetwo");
    expect(other && recordShareImage(other, "https://example.com")).toBeNull();

    const cat = await getRecord(t.db, "category", catId);
    await expect(
      updateRecord(t.db, "category", catId, Number(cat?.["version"]), { og_media_id: tinyId }, a.publisher),
    ).rejects.toBeInstanceOf(ValidationError);
    await updateRecord(t.db, "category", catId, Number(cat?.["version"]), { og_media_id: cardId }, a.publisher);
    const pubCat = await getCategoryBySlug(t.db, "share-cat");
    expect(pubCat && recordShareImage(pubCat, "https://example.com")?.width).toBe(1200);

    const cmpValues = await canonicalizeComparison(t.db, {
      software_a_id: s1,
      software_b_id: s2,
      title: "Shareone vs Sharetwo",
      summary: "Summary",
      body_blocks: "[]",
      source_urls: "[]",
      last_verified_at: "2026-12-01T00:00:00.000Z",
      og_media_id: cardId,
      noindex: 0,
    });
    const cmpId = await createRecord(t.db, "comparison", cmpValues, a.editor);
    await publishThrough(t.db, "comparison", cmpId, a);
    const cmp = await getComparisonBySlug(t.db, "shareone-vs-sharetwo");
    expect(cmp && recordShareImage(cmp, "https://example.com")?.url).toMatch(/\/media\/.+\.jpg$/);

    await expect(deleteMedia(t.db, cardId, a.editor)).rejects.toThrow(/share image/);
  });
});
