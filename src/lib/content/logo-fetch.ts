import { ForbiddenError } from "../auth/permissions";
import { sniffImage } from "../media";
import { isSharedCompanyUrl, safeHttpUrl } from "../validation";
import { uploadSoftwareLogo } from "./logo";
import type { Actor } from "./store";

/**
 * Fetches a product's own icon from its official website and attaches it as the logo (admin "Fetch logos").
 *
 * Runs inside the Worker, a few products per request (each product costs up to MAX_FETCHES outbound requests).
 * Every response is untrusted: sizes are capped, the image type is decided from the bytes (SVG is never stored),
 * only public http(s) hosts are fetched, and nothing is sent but a plain GET without cookies. The source URL is
 * recorded in the media rights note so editors can check where each logo came from.
 */
export const LOGO_BATCH = 3;
/** Logos are shown at up to 64 CSS px; 64px+ is preferred, 48px is accepted when nothing larger exists. */
export const MIN_LOGO_PX = 48;
const GOOD_LOGO_PX = 64;
const MAX_PAGE_BYTES = 512 * 1024;
const MAX_MANIFEST_BYTES = 128 * 1024;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_IMAGES_TRIED = 6;
const TIMEOUT_MS = 8000;
const USER_AGENT =
  "Mozilla/5.0 (compatible; FindBetterAlternativesLogoFetcher/1.0; +https://findbetteralternatives.com)";

export interface IconCandidate {
  url: string;
  size: number;
  source: string;
}

/** Only public web hosts: no IP literals, no localhost or internal-looking names. */
export function isFetchableUrl(input: string | null | undefined): string | null {
  const safe = safeHttpUrl(input);
  if (!safe) return null;
  const u = new URL(safe);
  const host = u.hostname.toLowerCase();
  if (/^\d+(\.\d+){3}$/.test(host) || host.includes(":") || host.startsWith("[")) return null;
  if (/(^|\.)(localhost|local|internal|intranet|lan|home|corp)$/.test(host)) return null;
  if (u.port && u.port !== "80" && u.port !== "443") return null;
  return u.href;
}

const attr = (tag: string, name: string): string | undefined =>
  tag
    .match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"))
    ?.slice(1)
    .find((v) => v !== undefined);

const decodeEntities = (s: string) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&#x2F;/gi, "/")
    .replace(/&#47;/g, "/")
    .replace(/&quot;/g, '"');

function sizeOf(sizes: string | undefined): number {
  if (!sizes) return 0;
  if (/any/i.test(sizes)) return 0;
  return Math.max(0, ...sizes.split(/\s+/).map((s) => Number(s.toLowerCase().split("x")[0]) || 0));
}

const isSvg = (url: string, type?: string) => /\.svgz?(\?|#|$)/i.test(url) || /svg/i.test(type ?? "");

/** Icon links in the page head (icon, shortcut icon, apple-touch-icon), plus the web app manifest URL. */
export function parseHead(html: string, pageUrl: string): { icons: IconCandidate[]; manifest: string | null } {
  const end = html.search(/<\/head>/i);
  const head = end > 0 ? html.slice(0, end) : html.slice(0, 200_000);
  const icons: IconCandidate[] = [];
  let manifest: string | null = null;
  for (const m of head.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    const rel = (attr(tag, "rel") ?? "").toLowerCase();
    const href = attr(tag, "href");
    if (!href) continue;
    let url: string;
    try {
      url = new URL(decodeEntities(href), pageUrl).href;
    } catch {
      continue;
    }
    if (rel.split(/\s+/).includes("manifest")) {
      manifest ??= url;
      continue;
    }
    if (!/icon/.test(rel) || /mask-icon/.test(rel) || isSvg(url, attr(tag, "type"))) continue;
    const apple = rel.includes("apple-touch-icon");
    icons.push({
      url,
      size: sizeOf(attr(tag, "sizes")) || (apple ? 180 : 32),
      source: apple ? "apple-touch-icon" : "icon",
    });
  }
  return { icons, manifest };
}

export function parseManifest(json: unknown, manifestUrl: string): IconCandidate[] {
  const icons = (json as { icons?: { src?: unknown; sizes?: unknown; type?: unknown }[] } | null)?.icons;
  if (!Array.isArray(icons)) return [];
  const out: IconCandidate[] = [];
  for (const ic of icons) {
    if (typeof ic?.src !== "string") continue;
    let url: string;
    try {
      url = new URL(ic.src, manifestUrl).href;
    } catch {
      continue;
    }
    if (isSvg(url, typeof ic.type === "string" ? ic.type : undefined)) continue;
    out.push({ url, size: sizeOf(typeof ic.sizes === "string" ? ic.sizes : undefined), source: "manifest" });
  }
  return out;
}

/** Largest first; well-known fallbacks last; duplicates and non-public URLs removed. */
export function rankCandidates(found: IconCandidate[], origin: string): IconCandidate[] {
  const all = [
    ...found,
    { url: `${origin}/apple-touch-icon.png`, size: 180, source: "apple-touch-icon (default path)" },
    { url: `${origin}/favicon.png`, size: 2, source: "favicon.png" },
    { url: `${origin}/favicon.ico`, size: 1, source: "favicon.ico" },
  ];
  const seen = new Set<string>();
  return all
    .filter((c) => isFetchableUrl(c.url) && !seen.has(c.url) && seen.add(c.url))
    .sort((a, b) => b.size - a.size);
}

/** ICO files often embed PNG images; returns the largest embedded PNG, or null. */
export function pngFromIco(b: Uint8Array): Uint8Array | null {
  if (b.length < 6 || b[0] !== 0 || b[1] !== 0 || b[2] !== 1 || b[3] !== 0) return null;
  const count = (b[4] ?? 0) | ((b[5] ?? 0) << 8);
  let best: Uint8Array | null = null;
  let bestPx = 0;
  for (let i = 0; i < Math.min(count, 64); i++) {
    const o = 6 + i * 16;
    if (o + 16 > b.length) break;
    const px = (b[o] ?? 0) || 256;
    const len = ((b[o + 8] ?? 0) | ((b[o + 9] ?? 0) << 8) | ((b[o + 10] ?? 0) << 16) | ((b[o + 11] ?? 0) << 24)) >>> 0;
    const off =
      ((b[o + 12] ?? 0) | ((b[o + 13] ?? 0) << 8) | ((b[o + 14] ?? 0) << 16) | ((b[o + 15] ?? 0) << 24)) >>> 0;
    if (!len || off + len > b.length) continue;
    const data = b.subarray(off, off + len);
    if (data[0] === 0x89 && data[1] === 0x50 && px > bestPx) {
      best = data;
      bestPx = px;
    }
  }
  return best;
}

async function readCapped(res: Response, max: number): Promise<Uint8Array | null> {
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > max || !res.body) {
    await res.body?.cancel();
    return null;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.byteLength;
  }
  return out;
}

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

async function get(fetcher: Fetcher, url: string, accept: string): Promise<Response | null> {
  try {
    const res = await fetcher(url, {
      method: "GET",
      redirect: "follow",
      headers: { "user-agent": USER_AGENT, accept },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok || !isFetchableUrl(res.url || url)) {
      await res.body?.cancel();
      return null;
    }
    return res;
  } catch {
    return null;
  }
}

export interface FoundLogo {
  bytes: Uint8Array;
  ext: string;
  src: string;
  px: number;
}

/** Finds the best icon (at least MIN_LOGO_PX square-ish pixels) on the official website, or explains why not. */
export async function findLogo(officialUrl: string, fetcher: Fetcher): Promise<FoundLogo | { error: string }> {
  const start = isFetchableUrl(officialUrl);
  if (!start) return { error: "The official website address cannot be fetched." };
  if (isSharedCompanyUrl(start))
    return {
      error:
        "This product lives on a shared company website, whose icon is usually the company's logo rather than the product's. Upload this logo by hand.",
    };
  const page = await get(fetcher, start, "text/html,application/xhtml+xml");
  const found: IconCandidate[] = [];
  let pageUrl = start;
  if (page) {
    pageUrl = isFetchableUrl(page.url) ?? start;
    const html = await readCapped(page, MAX_PAGE_BYTES).catch(() => null);
    if (html) {
      const { icons, manifest } = parseHead(new TextDecoder().decode(html), pageUrl);
      found.push(...icons);
      const mUrl = isFetchableUrl(manifest);
      if (mUrl) {
        const m = await get(fetcher, mUrl, "application/manifest+json,application/json");
        const body = m ? await readCapped(m, MAX_MANIFEST_BYTES).catch(() => null) : null;
        if (body) {
          try {
            found.push(...parseManifest(JSON.parse(new TextDecoder().decode(body)), mUrl));
          } catch {
            /* not JSON: ignore */
          }
        }
      }
    }
  }
  let smallest: number | null = null;
  let fallback: FoundLogo | null = null;
  for (const c of rankCandidates(found, new URL(pageUrl).origin).slice(0, MAX_IMAGES_TRIED)) {
    const res = await get(fetcher, c.url, "image/avif,image/webp,image/png,image/*");
    const raw = res ? await readCapped(res, MAX_IMAGE_BYTES).catch(() => null) : null;
    if (!raw) continue;
    const bytes = pngFromIco(raw) ?? raw;
    const s = sniffImage(bytes);
    if (!s) continue;
    const px = Math.min(s.width ?? 0, s.height ?? 0) || (s.mime === "image/avif" ? MIN_LOGO_PX : 0);
    if (px >= GOOD_LOGO_PX) return { bytes, ext: s.ext, src: c.url, px };
    if (px >= MIN_LOGO_PX && (!fallback || px > fallback.px)) fallback = { bytes, ext: s.ext, src: c.url, px };
    smallest = Math.max(smallest ?? 0, px);
  }
  if (fallback) return fallback;
  if (!page) return { error: "The official website did not respond (or blocked the request)." };
  if (smallest !== null)
    return { error: `Only a small icon was found (${smallest}px; at least ${MIN_LOGO_PX}px needed).` };
  return { error: "No usable PNG, JPEG, WebP or AVIF icon was found (SVG-only icons cannot be stored)." };
}

export interface LogoTarget {
  id: number;
  slug: string;
  name: string;
  official_url: string;
  status: string;
  version: number;
}

export interface LogoResult {
  id: number;
  slug: string;
  name: string;
  ok: boolean;
  message: string;
}

const WHERE = `deleted_at IS NULL AND logo_media_id IS NULL AND official_url IS NOT NULL AND official_url <> ''`;

export async function countMissingLogos(db: D1Database, draftsOnly: boolean): Promise<number> {
  const row = await db
    .prepare(`SELECT COUNT(*) AS n FROM software WHERE ${WHERE}${draftsOnly ? " AND status = 'draft'" : ""}`)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** Processes the next few products (by id, after `afterId`) that have a website but no logo. */
export async function fetchLogoBatch(
  db: D1Database,
  bucket: R2Bucket,
  actor: Actor,
  opts: { afterId: number; draftsOnly: boolean; fetcher: Fetcher; limit?: number; today?: string },
): Promise<{ results: LogoResult[]; lastId: number; done: boolean }> {
  const limit = opts.limit ?? LOGO_BATCH;
  const { results: rows } = await db
    .prepare(
      `SELECT id, slug, name, official_url, status, version FROM software
       WHERE ${WHERE}${opts.draftsOnly ? " AND status = 'draft'" : ""} AND id > ? ORDER BY id LIMIT ?`,
    )
    .bind(opts.afterId, limit)
    .all<LogoTarget>();
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const results: LogoResult[] = [];
  for (const t of rows) {
    const base = { id: t.id, slug: t.slug, name: t.name };
    const found = await findLogo(t.official_url, opts.fetcher);
    if ("error" in found) {
      results.push({ ...base, ok: false, message: found.error });
      continue;
    }
    const src = found.src.length > 200 ? `${found.src.slice(0, 197)}...` : found.src;
    const rights =
      `Official icon from the product's own website (${src}), fetched automatically on ${today} by the admin ` +
      `logo tool. Used only to identify ${t.name.slice(0, 80)} in editorial listings; the trademark belongs to its owner.`;
    try {
      await uploadSoftwareLogo(
        db,
        bucket,
        t.id,
        Number(t.version),
        { filename: `${t.slug}-logo.${found.ext}`, bytes: found.bytes, alt: `${t.name} logo`, rights },
        actor,
      );
      results.push({
        ...base,
        ok: true,
        message: `Logo attached (${found.px}px, from ${new URL(found.src).hostname}).`,
      });
    } catch (e) {
      const msg =
        e instanceof ForbiddenError
          ? "Your role cannot edit this product in its current status."
          : e instanceof Error
            ? e.message
            : "Upload failed.";
      results.push({ ...base, ok: false, message: msg });
    }
  }
  const lastId = rows.at(-1)?.id ?? opts.afterId;
  return { results, lastId, done: rows.length < limit };
}
