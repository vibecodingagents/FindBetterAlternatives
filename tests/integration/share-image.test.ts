import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { actors, publishThrough } from "../helpers/fixtures";
import { deleteMedia, uploadMedia } from "~/lib/media";
import { createRecord } from "~/lib/content/store";
import { assertShareImage, shareImageOptions } from "~/lib/content/share-media";
import { parsePageForm } from "~/lib/content/forms";
import { getPage } from "~/lib/public/content";
import { pageShareImage, shareImageProblem } from "~/lib/share-image";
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
    const share = pageShareImage(page, "https://staging.example.workers.dev");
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
    expect(page && pageShareImage(page, "https://example.com")).toBeNull();
  });
});
