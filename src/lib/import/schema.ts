import { PLATFORMS, PRICE_MODELS } from "../content/forms";
import { isValidSlug, normalizeDomain, normalizeName, safeHttpUrl, slugify } from "../validation";

/**
 * Versioned CSV schema for software imports (CMS_BULK_IMPORT_AND_PUBLISHING.md). Version 1.
 * Only `name` is required. Import never sets status, prices, affiliate or sponsorship data.
 */
export const SCHEMA_VERSION = "1";
export const MAX_ROWS = 500;

export const COLUMNS = [
  { name: "name", required: true, help: "Product name (max 120 characters)." },
  { name: "slug", required: false, help: "URL slug; generated from the name when blank." },
  { name: "category", required: false, help: "Category name; an unknown category is created as a draft." },
  { name: "official_url", required: false, help: "Official website (http/https). Blank → flagged for verification." },
  { name: "tagline", required: false, help: "One-line description (max 160)." },
  { name: "summary", required: false, help: "Original editorial summary (max 2000)." },
  { name: "price_model", required: false, help: `One of: ${PRICE_MODELS.join(", ")}.` },
  { name: "license", required: false, help: "e.g. proprietary, MIT, AGPL-3.0 (max 80)." },
  { name: "platforms", required: false, help: `Separated by | or ;. Allowed: ${PLATFORMS.join(", ")}.` },
  { name: "source_url", required: false, help: "Evidence URL(s), separated by | ." },
] as const;

/** Columns tolerated for compatibility with the seed file; their values are never written to records. */
export const IGNORED_COLUMNS = [
  "editorial_status",
  "publish",
  "trend_evidence",
  "price",
  "affiliate_url",
  "affiliate_disclosure_required",
  "sponsored",
  "source_urls",
] as const;

const KNOWN = new Set<string>([...COLUMNS.map((c) => c.name), ...IGNORED_COLUMNS]);

export interface RowMessage {
  field: string;
  message: string;
  level: "error" | "warning";
}

export interface NormalizedRow {
  name: string;
  slug: string;
  name_normalized: string;
  domain_normalized: string | null;
  official_url: string | null;
  category: string | null;
  tagline: string | null;
  summary: string | null;
  price_model: string;
  license: string | null;
  platforms: string[];
  source_urls: string[];
  /** Private editor note (e.g. seed trend evidence); never public. */
  import_note: string | null;
}

export interface HeaderCheck {
  index: Map<string, number>;
  warnings: string[];
}

export function checkHeader(header: string[]): HeaderCheck {
  const index = new Map<string, number>();
  const warnings: string[] = [];
  header.forEach((h, i) => {
    const key = h.trim().toLowerCase();
    if (!key) return;
    if (index.has(key)) throw new Error(`Column “${key}” appears more than once in the header.`);
    index.set(key, i);
    if (!KNOWN.has(key)) warnings.push(`Unknown column “${key}” is ignored.`);
  });
  for (const c of COLUMNS)
    if (c.required && !index.has(c.name)) throw new Error(`Required column “${c.name}” is missing.`);
  return { index, warnings };
}

const truthy = (v: string) => /^(true|yes|1|y)$/i.test(v.trim());
const splitList = (v: string) =>
  v
    .split(/[|;\n]/)
    .map((s) => s.trim())
    .filter(Boolean);

export function normalizeRow(
  cells: string[],
  h: HeaderCheck,
  headerLength: number,
): { row: NormalizedRow | null; messages: RowMessage[]; raw: Record<string, string> } {
  const messages: RowMessage[] = [];
  const err = (field: string, message: string) => messages.push({ field, message, level: "error" });
  const warn = (field: string, message: string) => messages.push({ field, message, level: "warning" });
  const raw: Record<string, string> = {};
  for (const [k, i] of h.index) raw[k] = cells[i] ?? "";
  const get = (k: string) => (raw[k] ?? "").trim();

  if (cells.length !== headerLength) err("_row", `Expected ${headerLength} values, found ${cells.length}.`);

  const name = get("name").replace(/\s+/g, " ");
  if (!name) err("name", "Name is required.");
  else if (name.length > 120) err("name", "Name must be 120 characters or fewer.");

  const slugRaw = get("slug").toLowerCase();
  const slug = slugRaw || slugify(name);
  if (!isValidSlug(slug)) err("slug", "Slug must use lowercase letters, numbers and single hyphens (max 80).");

  const urlRaw = get("official_url");
  const official = urlRaw ? safeHttpUrl(urlRaw) : null;
  if (urlRaw && !official) err("official_url", `Not a valid http(s) URL: ${urlRaw.slice(0, 100)}`);
  if (!urlRaw) warn("official_url", "No official URL: the draft is flagged for verification.");

  const category = get("category").replace(/\s+/g, " ") || null;
  if (category && category.length > 100) err("category", "Category must be 100 characters or fewer.");

  const tagline = get("tagline") || null;
  if (tagline && tagline.length > 160) err("tagline", "Tagline must be 160 characters or fewer.");
  const summary = get("summary") || null;
  if (summary && summary.length > 2000) err("summary", "Summary must be 2000 characters or fewer.");

  const priceModel = (get("price_model") || "unknown").toLowerCase().replace(/[\s-]+/g, "_");
  if (!(PRICE_MODELS as readonly string[]).includes(priceModel))
    err("price_model", `Unknown price model “${get("price_model")}”.`);

  const license = get("license") || null;
  if (license && license.length > 80) err("license", "License must be 80 characters or fewer.");

  const platforms: string[] = [];
  for (const p of splitList(get("platforms"))) {
    const key = p.toLowerCase().replace(/[\s-]+/g, "_");
    if ((PLATFORMS as readonly string[]).includes(key)) {
      if (!platforms.includes(key)) platforms.push(key);
    } else err("platforms", `Unknown platform “${p}”.`);
  }

  const sources: string[] = [];
  for (const s of [...splitList(get("source_url")), ...splitList(get("source_urls"))].slice(0, 20)) {
    const u = safeHttpUrl(s);
    if (u) sources.push(u);
    else err("source_url", `Not a valid http(s) URL: ${s.slice(0, 100)}`);
  }

  // Fields that imports never apply (status, money and sponsorship stay under editorial/monetization control).
  if (truthy(get("publish")) || /^(published|approved)$/i.test(get("editorial_status")))
    warn("publish", "Publishing instructions are ignored: imports are always created as drafts.");
  const price = get("price");
  if (price && !/^(unverified|unknown|n\/a)?$/i.test(price))
    warn("price", "Price is ignored: prices are added by an editor with a verification date.");
  if (get("affiliate_url")) warn("affiliate_url", "Affiliate URL is ignored: manage affiliate links in Monetization.");
  if (truthy(get("sponsored"))) warn("sponsored", "Sponsored flag is ignored: promotions are managed separately.");

  const trend = get("trend_evidence");
  const importNote = trend ? `Import note (unverified): ${trend.slice(0, 300)}` : null;

  if (messages.some((m) => m.level === "error")) return { row: null, messages, raw };
  return {
    row: {
      name,
      slug,
      name_normalized: normalizeName(name) || slug.replace(/-/g, ""),
      domain_normalized: normalizeDomain(official),
      official_url: official,
      category,
      tagline,
      summary,
      price_model: priceModel,
      license,
      platforms,
      source_urls: sources,
      import_note: importNote,
    },
    messages,
    raw,
  };
}

export function templateCsvHeader(): string[] {
  return COLUMNS.map((c) => c.name);
}
