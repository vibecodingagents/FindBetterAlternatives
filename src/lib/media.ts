import { assertCan } from "./auth/permissions";
import { auditStatement } from "./audit";
import { randomToken } from "./auth/crypto";
import { NotFoundError, ValidationError, WorkflowError } from "./errors";
import { nowIso } from "./time";
import type { Actor } from "./content/store";

/**
 * Media library (ADR-007). Files are stored in R2 under random keys and served from /media/{key}.
 * The type is decided from the file's bytes (never its name or the browser's claim); SVG is refused (script risk).
 */
export const MAX_MEDIA_BYTES = 5 * 1024 * 1024;

export interface Sniffed {
  mime: "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "image/avif";
  ext: string;
  width: number | null;
  height: number | null;
}

const u16be = (b: Uint8Array, o: number) => ((b[o] ?? 0) << 8) | (b[o + 1] ?? 0);
const u16le = (b: Uint8Array, o: number) => (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8);
const u24le = (b: Uint8Array, o: number) => u16le(b, o) | ((b[o + 2] ?? 0) << 16);
const u32be = (b: Uint8Array, o: number) => ((u16be(b, o) << 16) >>> 0) + u16be(b, o + 2);
const ascii = (b: Uint8Array, o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n));

function jpegSize(b: Uint8Array): [number, number] | null {
  let o = 2;
  while (o + 9 < b.length) {
    if (b[o] !== 0xff) return null;
    const marker = b[o + 1] ?? 0;
    const len = u16be(b, o + 2);
    // SOF0–SOF15 except DHT (C4), JPG (C8) and DAC (CC) carry the frame size.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return [u16be(b, o + 7), u16be(b, o + 5)];
    o += 2 + len;
  }
  return null;
}

export function sniffImage(b: Uint8Array): Sniffed | null {
  if (b.length < 16) return null;
  if (b[0] === 0x89 && ascii(b, 1, 3) === "PNG" && b[4] === 0x0d && b[5] === 0x0a)
    return { mime: "image/png", ext: "png", width: u32be(b, 16), height: u32be(b, 20) };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    const s = jpegSize(b);
    return { mime: "image/jpeg", ext: "jpg", width: s?.[0] ?? null, height: s?.[1] ?? null };
  }
  if (ascii(b, 0, 6) === "GIF87a" || ascii(b, 0, 6) === "GIF89a")
    return { mime: "image/gif", ext: "gif", width: u16le(b, 6), height: u16le(b, 8) };
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") {
    const chunk = ascii(b, 12, 4);
    let w: number | null = null;
    let h: number | null = null;
    if (chunk === "VP8X") {
      w = u24le(b, 24) + 1;
      h = u24le(b, 27) + 1;
    } else if (chunk === "VP8 ") {
      w = u16le(b, 26) & 0x3fff;
      h = u16le(b, 28) & 0x3fff;
    } else if (chunk === "VP8L") {
      const bits = (b[21] ?? 0) | ((b[22] ?? 0) << 8) | ((b[23] ?? 0) << 16) | ((b[24] ?? 0) << 24);
      w = (bits & 0x3fff) + 1;
      h = ((bits >>> 14) & 0x3fff) + 1;
    }
    return { mime: "image/webp", ext: "webp", width: w, height: h };
  }
  if (ascii(b, 4, 4) === "ftyp" && ["avif", "avis"].includes(ascii(b, 8, 4)))
    return { mime: "image/avif", ext: "avif", width: null, height: null };
  return null;
}

export interface MediaRow {
  id: number;
  r2_key: string;
  filename: string;
  mime: string;
  bytes: number;
  width: number | null;
  height: number | null;
  alt_text: string;
  rights_note: string | null;
  uploader_id: number | null;
  created_at: string;
  deleted_at: string | null;
}

export const mediaUrl = (key: string) => `/media/${key}`;

export async function uploadMedia(
  db: D1Database,
  bucket: R2Bucket,
  input: { filename: string; bytes: Uint8Array; alt: string; rights: string },
  actor: Actor,
): Promise<number> {
  assertCan(actor.role, "content.edit");
  const errors: Record<string, string> = {};
  const alt = input.alt.trim();
  const rights = input.rights.trim();
  if (!alt) errors["alt_text"] = "Describe the image for screen-reader users.";
  else if (alt.length > 300) errors["alt_text"] = "Keep alt text under 300 characters.";
  if (!rights) errors["rights_note"] = "Record where the image comes from and why we may use it.";
  else if (rights.length > 500) errors["rights_note"] = "Keep this under 500 characters.";
  if (input.bytes.byteLength === 0) errors["file"] = "Choose an image file.";
  else if (input.bytes.byteLength > MAX_MEDIA_BYTES) errors["file"] = "Images must be 5 MB or smaller.";
  const sniffed = errors["file"] ? null : sniffImage(input.bytes);
  if (!errors["file"] && !sniffed) errors["file"] = "Only PNG, JPEG, GIF, WebP and AVIF images are accepted (no SVG).";
  if (Object.keys(errors).length || !sniffed) throw new ValidationError(errors);

  const now = nowIso();
  const key = `${now.slice(0, 7).replace("-", "/")}/${randomToken(12)}.${sniffed.ext}`;
  const filename = input.filename.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || `image.${sniffed.ext}`;
  await bucket.put(key, input.bytes, { httpMetadata: { contentType: sniffed.mime } });
  try {
    const row = await db
      .prepare(
        `INSERT INTO media (r2_key, filename, mime, bytes, width, height, alt_text, rights_note, uploader_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      )
      .bind(
        key,
        filename,
        sniffed.mime,
        input.bytes.byteLength,
        sniffed.width,
        sniffed.height,
        alt,
        rights,
        actor.id,
        now,
      )
      .first<{ id: number }>();
    if (!row) throw new Error("Media row was not created.");
    await auditStatement(db, {
      actorId: actor.id,
      action: "media.upload",
      entityType: "media",
      entityId: row.id,
      summary: filename,
      ipHash: actor.ipHash ?? null,
    }).run();
    return row.id;
  } catch (e) {
    await bucket.delete(key); // never leave an orphaned object behind
    throw e;
  }
}

export async function listMedia(db: D1Database, opts: { limit?: number; offset?: number; q?: string } = {}) {
  const q = opts.q?.trim();
  const where = q ? "deleted_at IS NULL AND (filename LIKE ?1 OR alt_text LIKE ?1)" : "deleted_at IS NULL";
  const binds = q ? [`%${q.replace(/[%_]/g, "")}%`] : [];
  const total =
    (
      await db
        .prepare(`SELECT COUNT(*) AS n FROM media WHERE ${where}`)
        .bind(...binds)
        .first<{ n: number }>()
    )?.n ?? 0;
  const rows = (
    await db
      .prepare(`SELECT * FROM media WHERE ${where} ORDER BY id DESC LIMIT ? OFFSET ?`)
      .bind(...binds, Math.min(opts.limit ?? 60, 200), opts.offset ?? 0)
      .all<MediaRow>()
  ).results;
  return { rows, total };
}

export async function mediaOptions(db: D1Database) {
  return (
    await db
      .prepare("SELECT id, filename, alt_text FROM media WHERE deleted_at IS NULL ORDER BY id DESC LIMIT 500")
      .all<{ id: number; filename: string; alt_text: string }>()
  ).results;
}

export async function getMediaByKey(db: D1Database, key: string) {
  return db.prepare("SELECT * FROM media WHERE r2_key = ? AND deleted_at IS NULL").bind(key).first<MediaRow>();
}

export async function mediaByIds(db: D1Database, ids: number[]): Promise<Map<number, MediaRow>> {
  const map = new Map<number, MediaRow>();
  const uniq = [...new Set(ids)].slice(0, 100);
  if (!uniq.length) return map;
  const rows = (
    await db
      .prepare(`SELECT * FROM media WHERE id IN (${uniq.map(() => "?").join(",")}) AND deleted_at IS NULL`)
      .bind(...uniq)
      .all<MediaRow>()
  ).results;
  for (const r of rows) map.set(r.id, r);
  return map;
}

export async function updateMedia(db: D1Database, id: number, alt: string, rights: string, actor: Actor) {
  assertCan(actor.role, "content.edit");
  const errors: Record<string, string> = {};
  if (!alt.trim() || alt.length > 300) errors["alt_text"] = "Alt text is required (max 300 characters).";
  if (!rights.trim() || rights.length > 500) errors["rights_note"] = "A rights note is required (max 500 characters).";
  if (Object.keys(errors).length) throw new ValidationError(errors);
  const res = await db.batch([
    db
      .prepare("UPDATE media SET alt_text = ?, rights_note = ? WHERE id = ? AND deleted_at IS NULL")
      .bind(alt.trim(), rights.trim(), id),
    auditStatement(db, { actorId: actor.id, action: "media.update", entityType: "media", entityId: id }),
  ]);
  if (!res[0]?.meta.changes) throw new NotFoundError("Image not found.");
}

/** Soft delete. Refused while the image is a logo, promotion creative or share image, so nothing breaks silently. */
export async function deleteMedia(db: D1Database, id: number, actor: Actor) {
  assertCan(actor.role, "content.edit");
  const used = await db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM software WHERE logo_media_id = ?1 AND deleted_at IS NULL)
            + (SELECT COUNT(*) FROM promotion_campaigns WHERE creative_media_id = ?1 AND deleted_at IS NULL)
            + (SELECT COUNT(*) FROM pages WHERE og_media_id = ?1 AND deleted_at IS NULL)
            + (SELECT COUNT(*) FROM software WHERE og_media_id = ?1 AND deleted_at IS NULL)
            + (SELECT COUNT(*) FROM categories WHERE og_media_id = ?1 AND deleted_at IS NULL)
            + (SELECT COUNT(*) FROM comparisons WHERE og_media_id = ?1 AND deleted_at IS NULL) AS n`,
    )
    .bind(id)
    .first<{ n: number }>();
  if ((used?.n ?? 0) > 0)
    throw new WorkflowError(
      "This image is in use as a logo, promotion creative or share image. Replace it there first.",
    );
  const res = await db.batch([
    db.prepare("UPDATE media SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL").bind(nowIso(), id),
    auditStatement(db, { actorId: actor.id, action: "media.delete", entityType: "media", entityId: id }),
  ]);
  if (!res[0]?.meta.changes) throw new NotFoundError("Image not found.");
}

const MEDIA_PATH = /^\/media\/(\d{4}\/\d{2}\/[A-Za-z0-9_-]{8,40}\.(?:png|jpg|gif|webp|avif))$/;

/**
 * Serves /media/{key} (called from middleware because media URLs carry a file extension and no trailing slash).
 * Content-Type comes from the sniffed type stored in D1, never from the request.
 */
export async function serveMedia(
  db: D1Database,
  bucket: R2Bucket,
  path: string,
  request: Request,
): Promise<Response | null> {
  if (!path.startsWith("/media/")) return null;
  const key = MEDIA_PATH.exec(path)?.[1];
  const row = key ? await getMediaByKey(db, key) : null;
  if (!key || !row) return new Response("Not found", { status: 404 });
  const etag = `"${row.id}-${row.bytes}"`;
  if (request.headers.get("if-none-match") === etag)
    return new Response(null, { status: 304, headers: { ETag: etag } });
  const obj = await bucket.get(key);
  if (!obj) return new Response("Not found", { status: 404 });
  return new Response(request.method === "HEAD" ? null : obj.body, {
    headers: {
      "Content-Type": row.mime,
      "Content-Length": String(row.bytes),
      "Cache-Control": "public, max-age=31536000, immutable",
      "Content-Disposition": "inline",
      ETag: etag,
    },
  });
}
