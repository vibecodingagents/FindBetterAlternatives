import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { actors, publishThrough, publishedCategory, readySoftware } from "../helpers/fixtures";
import { deleteMedia, getMediaByKey, listMedia, sniffImage, uploadMedia } from "~/lib/media";
import { createRecord, getRecord } from "~/lib/content/store";
import { uploadSoftwareLogo } from "~/lib/content/logo";
import { getSoftwareBySlug, resolveBlocks, sitemapEntries, sitemapXml } from "~/lib/public/content";
import { ForbiddenError } from "~/lib/auth/permissions";
import { ConflictError, ValidationError, WorkflowError } from "~/lib/errors";

// 1×1 PNG and a tiny GIF.
const PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="),
  (c) => c.charCodeAt(0),
);
const GIF = Uint8Array.from(atob("R0lGODlhAgADAIAAAP///wAAACH5BAEAAAAALAAAAAACAAMAAAICjI8AOw=="), (c) =>
  c.charCodeAt(0),
);

let t: TestDb;
let a: Awaited<ReturnType<typeof actors>>;
beforeAll(async () => {
  t = await createTestDb();
  a = await actors(t.db);
});
afterAll(async () => {
  await t.dispose();
});

describe("media sniffing", () => {
  it("detects real image types and dimensions from bytes", () => {
    expect(sniffImage(PNG)).toEqual({ mime: "image/png", ext: "png", width: 1, height: 1 });
    expect(sniffImage(GIF)).toMatchObject({ mime: "image/gif", width: 2, height: 3 });
  });
  it("rejects SVG, HTML and other files regardless of name", () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    expect(sniffImage(enc('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).toBeNull();
    expect(sniffImage(enc("<!doctype html><script>alert(1)</script>"))).toBeNull();
    expect(sniffImage(enc("%PDF-1.7 ........"))).toBeNull();
  });
});

describe("media library", () => {
  it("stores uploads in R2 under a random key with alt text and a rights note", async () => {
    const id = await uploadMedia(
      t.db,
      t.bucket,
      { filename: "logo.png", bytes: PNG, alt: "Acme logo", rights: "Press kit" },
      a.editor,
    );
    const { rows } = await listMedia(t.db);
    const row = rows.find((r) => r.id === id);
    expect(row).toMatchObject({ mime: "image/png", alt_text: "Acme logo", rights_note: "Press kit", width: 1 });
    expect(row?.r2_key).toMatch(/^\d{4}\/\d{2}\/[A-Za-z0-9_-]+\.png$/);
    const obj = await t.bucket.get(row?.r2_key ?? "");
    expect(obj?.httpMetadata?.contentType).toBe("image/png");
    expect(await getMediaByKey(t.db, row?.r2_key ?? "")).not.toBeNull();
  });

  it("validates type, size, alt text, rights and role", async () => {
    const up = (bytes: Uint8Array, alt = "x", rights = "y", actor = a.editor) =>
      uploadMedia(t.db, t.bucket, { filename: "evil.png", bytes, alt, rights }, actor);
    await expect(up(new TextEncoder().encode("<svg onload=alert(1)>"))).rejects.toThrow(ValidationError);
    await expect(up(new Uint8Array(5 * 1024 * 1024 + 1))).rejects.toThrow(/5 MB/);
    await expect(up(PNG, "")).rejects.toThrow(ValidationError);
    await expect(up(PNG, "alt", "")).rejects.toThrow(ValidationError);
    await expect(up(PNG, "alt", "r", a.viewer)).rejects.toThrow(ForbiddenError);
  });

  it("shows logos publicly, resolves image blocks, and refuses to delete an image in use", async () => {
    const logo = await uploadMedia(
      t.db,
      t.bucket,
      { filename: "l.gif", bytes: GIF, alt: "Logo", rights: "Vendor" },
      a.editor,
    );
    const cat = await publishedCategory(t.db, a, "media-cat");
    const sw = readySoftware("media-app", cat);
    await createRecord(t.db, "software", { ...sw.values, logo_media_id: logo }, a.editor, sw.rel);
    expect((await getSoftwareBySlug(t.db, "media-app", true))?.logo_key).toMatch(/\.gif$/);
    const { media } = await resolveBlocks(t.db, JSON.stringify([{ type: "image", media_id: logo, caption: "Hi" }]));
    expect(media.get(logo)?.alt_text).toBe("Logo");
    await expect(deleteMedia(t.db, logo, a.editor)).rejects.toThrow(WorkflowError);
    const spare = await uploadMedia(t.db, t.bucket, { filename: "s.png", bytes: PNG, alt: "S", rights: "R" }, a.editor);
    await deleteMedia(t.db, spare, a.editor);
    expect((await listMedia(t.db)).rows.some((r) => r.id === spare)).toBe(false);
  });

  it("lists a published profile's logo as an image in the sitemap, and only that profile's", async () => {
    const logo = await uploadMedia(
      t.db,
      t.bucket,
      { filename: "map.png", bytes: PNG, alt: "Mappy logo", rights: "Vendor" },
      a.editor,
    );
    const cat = await publishedCategory(t.db, a, "sitemap-logo-cat");
    const withLogo = readySoftware("mappy", cat);
    const id = await createRecord(
      t.db,
      "software",
      { ...withLogo.values, logo_media_id: logo },
      a.editor,
      withLogo.rel,
    );
    await publishThrough(t.db, "software", id, a);
    const plain = readySoftware("plainly", cat);
    await publishThrough(t.db, "software", await createRecord(t.db, "software", plain.values, a.editor, plain.rel), a);

    const entries = await sitemapEntries(t.db);
    const key = (await getSoftwareBySlug(t.db, "mappy"))?.logo_key;
    expect(entries.find((e) => e.path === "/software/mappy/")?.images).toEqual([`/media/${key}`]);
    expect(entries.find((e) => e.path === "/software/plainly/")?.images).toBeUndefined();
    const xml = sitemapXml("https://example.com", entries);
    expect(xml).toContain('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"');
    expect(xml).toContain(`<image:image><image:loc>https://example.com/media/${key}</image:loc></image:image>`);
  });

  it("uploads a logo and attaches it to a profile in one step, refusing stale or unauthorised forms", async () => {
    const cat = await publishedCategory(t.db, a, "logo-cat");
    const sw = readySoftware("logo-app", cat);
    const id = await createRecord(t.db, "software", sw.values, a.editor, sw.rel);
    const version = Number((await getRecord(t.db, "software", id))?.["version"]);
    const input = { filename: "logo.png", bytes: PNG, alt: "Logo App logo", rights: "Vendor press kit" };
    const before = (await listMedia(t.db)).total;

    await expect(uploadSoftwareLogo(t.db, t.bucket, id, version + 7, input, a.editor)).rejects.toThrow(ConflictError);
    await expect(uploadSoftwareLogo(t.db, t.bucket, id, version, input, a.viewer)).rejects.toThrow(ForbiddenError);
    await expect(uploadSoftwareLogo(t.db, t.bucket, id, version, { ...input, rights: "" }, a.editor)).rejects.toThrow(
      ValidationError,
    );
    expect((await listMedia(t.db)).total).toBe(before); // nothing stored by refused attempts

    const mediaId = await uploadSoftwareLogo(t.db, t.bucket, id, version, input, a.editor);
    const rec = await getRecord(t.db, "software", id);
    expect(rec?.["logo_media_id"]).toBe(mediaId);
    expect(rec?.["version"]).toBe(version + 1);
    expect((await listMedia(t.db)).rows.find((r) => r.id === mediaId)?.rights_note).toBe("Vendor press kit");
  });
});
