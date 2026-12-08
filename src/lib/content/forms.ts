import { parseBlocks } from "../blocks";
import { ValidationError } from "../errors";
import { bool, int, ints, lines, str, strs } from "../forms";
import { toIsoOrNull } from "../time";
import { isValidSlug, normalizeDomain, normalizeName, RESERVED_ROOT_SLUGS, safeHttpUrl, slugify } from "../validation";
import { PAGE_TEMPLATES, ROOT_COLLECTIONS, type Row } from "./entities";
import { CHECKLIST_KEYS } from "./readiness";

/**
 * Form → validated DB values for each content type. Every rule is server-side; the browser's
 * `required` attributes are a convenience only.
 */
export const PRICE_MODELS = [
  "unknown",
  "free",
  "freemium",
  "paid",
  "subscription",
  "one_time",
  "open_source",
  "contact_sales",
] as const;
export const PLATFORMS = [
  "web",
  "windows",
  "macos",
  "linux",
  "ios",
  "android",
  "browser_extension",
  "api",
  "self_hosted",
] as const;

class Errors {
  e: Record<string, string> = {};
  add(field: string, msg: string) {
    this.e[field] ??= msg;
  }
  len(field: string, v: string, max: number, required = false) {
    if (required && !v) this.add(field, "This field is required.");
    else if (v.length > max) this.add(field, `Keep this under ${max} characters.`);
  }
  throwIfAny() {
    if (Object.keys(this.e).length) throw new ValidationError(this.e);
  }
}

function slugField(err: Errors, form: FormData, fallbackFrom: string): string {
  const raw = str(form, "slug");
  const slug = raw ? raw.toLowerCase() : slugify(fallbackFrom);
  if (!isValidSlug(slug)) err.add("slug", "Use lowercase letters, numbers and single hyphens (max 80).");
  return slug;
}

function urlList(err: Errors, field: string, values: string[]): string {
  const out: string[] = [];
  for (const v of values.slice(0, 20)) {
    const u = safeHttpUrl(v);
    if (!u) err.add(field, `Not a valid http(s) URL: ${v.slice(0, 80)}`);
    else out.push(u);
  }
  return JSON.stringify(out);
}

function blocksField(err: Errors, form: FormData, field: string): string {
  const r = parseBlocks(str(form, field));
  if (!r.ok) {
    err.add(field, r.error);
    return "[]";
  }
  return JSON.stringify(r.blocks);
}

function seo(err: Errors, form: FormData): Row {
  const seoTitle = str(form, "seo_title");
  const seoDescription = str(form, "seo_description");
  err.len("seo_title", seoTitle, 70);
  err.len("seo_description", seoDescription, 170);
  return {
    seo_title: seoTitle || null,
    seo_description: seoDescription || null,
    noindex: bool(form, "noindex") ? 1 : 0,
  };
}

function dateField(err: Errors, form: FormData, field: string): string | null {
  const v = str(form, field);
  const iso = toIsoOrNull(v);
  if (v && !iso) err.add(field, "Use a valid date (YYYY-MM-DD).");
  return iso;
}

export function parseSoftwareForm(form: FormData): { values: Row; categoryIds: number[] } {
  const err = new Errors();
  const name = str(form, "name");
  err.len("name", name, 120, true);
  const slug = slugField(err, form, name);
  const tagline = str(form, "tagline");
  err.len("tagline", tagline, 160);
  const summary = str(form, "summary");
  err.len("summary", summary, 2000);
  const officialRaw = str(form, "official_url");
  const official = officialRaw ? safeHttpUrl(officialRaw) : null;
  if (officialRaw && !official) err.add("official_url", "Enter a full http(s) URL, e.g. https://example.com.");
  const pricingRaw = str(form, "pricing_url");
  const pricingUrl = pricingRaw ? safeHttpUrl(pricingRaw) : null;
  if (pricingRaw && !pricingUrl) err.add("pricing_url", "Enter a full http(s) URL, e.g. https://example.com/pricing.");
  const priceModel = str(form, "price_model") || "unknown";
  if (!(PRICE_MODELS as readonly string[]).includes(priceModel)) err.add("price_model", "Choose a pricing model.");
  const priceText = str(form, "price_text");
  err.len("price_text", priceText, 200);
  const priceVerified = dateField(err, form, "price_verified_at");
  if (priceText && !priceVerified) err.add("price_verified_at", "Pricing text requires the date you verified it.");
  const license = str(form, "license");
  err.len("license", license, 80);
  const platforms = strs(form, "platforms").filter((p) => (PLATFORMS as readonly string[]).includes(p));
  const editorialNotes = str(form, "editorial_notes");
  err.len("editorial_notes", editorialNotes, 5000);
  const checklist = Object.fromEntries(CHECKLIST_KEYS.map((k) => [k, bool(form, `check_${k}`)]));
  const values: Row = {
    name,
    slug,
    name_normalized: normalizeName(name) || slug.replace(/-/g, ""),
    domain_normalized: normalizeDomain(official),
    tagline: tagline || null,
    summary: summary || null,
    body_blocks: blocksField(err, form, "body_blocks"),
    official_url: official,
    pricing_url: pricingUrl,
    primary_category_id: int(form, "primary_category_id"),
    logo_media_id: int(form, "logo_media_id"),
    price_model: priceModel,
    price_text: priceText || null,
    price_verified_at: priceVerified,
    license: license || null,
    is_open_source: bool(form, "is_open_source") ? 1 : 0,
    self_hosted: bool(form, "self_hosted") ? 1 : 0,
    platforms: JSON.stringify(platforms),
    source_urls: urlList(err, "source_urls", lines(form, "source_urls")),
    last_verified_at: dateField(err, form, "last_verified_at"),
    needs_verification: bool(form, "needs_verification") ? 1 : 0,
    editorial_notes: editorialNotes || null,
    review_checklist: JSON.stringify(checklist),
    og_media_id: int(form, "og_media_id"),
    ...seo(err, form),
  };
  err.throwIfAny();
  const categoryIds = ints(form, "category_ids");
  const primary = values["primary_category_id"];
  if (typeof primary === "number" && !categoryIds.includes(primary)) categoryIds.push(primary);
  return { values, categoryIds };
}

export function parseCategoryForm(form: FormData): Row {
  const err = new Errors();
  const name = str(form, "name");
  err.len("name", name, 100, true);
  const description = str(form, "description");
  err.len("description", description, 2000);
  const values: Row = {
    name,
    slug: slugField(err, form, name),
    description: description || null,
    intro_blocks: blocksField(err, form, "intro_blocks"),
    parent_id: int(form, "parent_id"),
    sort_order: int(form, "sort_order") ?? 0,
    og_media_id: int(form, "og_media_id"),
    ...seo(err, form),
  };
  err.throwIfAny();
  return values;
}

/** Comparison slug/ordering is derived from the two products by the caller (see comparisons.ts). */
export function parseComparisonForm(form: FormData): Row {
  const err = new Errors();
  const a = int(form, "software_a_id");
  const b = int(form, "software_b_id");
  if (!a) err.add("software_a_id", "Choose the first product.");
  if (!b) err.add("software_b_id", "Choose the second product.");
  if (a && b && a === b) err.add("software_b_id", "Choose two different products.");
  const title = str(form, "title");
  err.len("title", title, 160, true);
  const summary = str(form, "summary");
  err.len("summary", summary, 2000);
  const verdict = str(form, "verdict");
  err.len("verdict", verdict, 2000);
  const values: Row = {
    software_a_id: a,
    software_b_id: b,
    title,
    summary: summary || null,
    verdict: verdict || null,
    body_blocks: blocksField(err, form, "body_blocks"),
    source_urls: urlList(err, "source_urls", lines(form, "source_urls")),
    last_verified_at: dateField(err, form, "last_verified_at"),
    og_media_id: int(form, "og_media_id"),
    ...seo(err, form),
  };
  err.throwIfAny();
  return values;
}

export function parsePageForm(form: FormData, fixedTemplate?: string): Row {
  const err = new Errors();
  const template = fixedTemplate ?? str(form, "template");
  if (!(PAGE_TEMPLATES as readonly string[]).includes(template)) err.add("template", "Choose a page template.");
  const title = str(form, "title");
  err.len("title", title, 160, true);
  const slug = template === "home" ? "home" : slugField(err, form, title);
  if (template === "page" && RESERVED_ROOT_SLUGS.has(slug))
    err.add("slug", "This URL is reserved by the site. Choose another slug.");
  if (
    template === "collection" &&
    slug !== "free-alternatives" &&
    slug !== "open-source" &&
    RESERVED_ROOT_SLUGS.has(slug)
  )
    err.add("slug", "This URL is reserved by the site. Choose another slug.");
  const excerpt = str(form, "excerpt");
  err.len("excerpt", excerpt, 400);
  const author = str(form, "author_name");
  err.len("author_name", author, 100);
  const canonicalRaw = str(form, "canonical_url");
  const canonical = canonicalRaw ? safeHttpUrl(canonicalRaw) : null;
  if (canonicalRaw && !canonical) err.add("canonical_url", "Enter a full https:// URL or leave blank.");
  const disclosure = str(form, "sponsor_disclosure");
  err.len("sponsor_disclosure", disclosure, 500);
  if (template === "sponsored" && !disclosure)
    err.add("sponsor_disclosure", "Sponsored pages must state who paid for them.");
  const values: Row = {
    template,
    slug,
    title,
    excerpt: excerpt || null,
    body_blocks: blocksField(err, form, "body_blocks"),
    category_id: int(form, "category_id"),
    author_name: author || null,
    canonical_url: canonical,
    sponsor_disclosure: disclosure || null,
    og_media_id: int(form, "og_media_id"),
    ...seo(err, form),
  };
  err.throwIfAny();
  return values;
}

export const isRootCollection = (slug: string) => ROOT_COLLECTIONS.has(slug);

/** Best-effort, unvalidated echo of a submitted software form so editors never lose input on a validation error. */
export function softwareFormEcho(form: FormData, base: Row = {}): { rec: Row; categoryIds: number[] } {
  const rec: Row = { ...base };
  for (const k of [
    "name",
    "slug",
    "official_url",
    "pricing_url",
    "tagline",
    "summary",
    "license",
    "price_model",
    "price_text",
    "price_verified_at",
    "last_verified_at",
    "editorial_notes",
    "seo_title",
    "seo_description",
    "body_blocks",
  ])
    rec[k] = str(form, k);
  rec["primary_category_id"] = int(form, "primary_category_id");
  rec["og_media_id"] = int(form, "og_media_id");
  for (const k of ["is_open_source", "self_hosted", "needs_verification", "noindex"]) rec[k] = bool(form, k) ? 1 : 0;
  rec["platforms"] = JSON.stringify(strs(form, "platforms"));
  rec["source_urls"] = JSON.stringify(lines(form, "source_urls"));
  rec["review_checklist"] = JSON.stringify(
    Object.fromEntries(CHECKLIST_KEYS.map((k) => [k, bool(form, `check_${k}`)])),
  );
  return { rec, categoryIds: ints(form, "category_ids") };
}

/** Generic unvalidated echo for category/comparison/page forms. */
export function genericFormEcho(form: FormData, base: Row = {}): Row {
  const rec: Row = { ...base };
  for (const [k, v] of form.entries()) {
    if (typeof v !== "string" || k.startsWith("_") || k === "op" || k === "version") continue;
    rec[k] = k.endsWith("_id") && /^\d+$/.test(v) ? Number(v) : v;
  }
  rec["noindex"] = bool(form, "noindex") ? 1 : 0;
  if (form.has("source_urls")) rec["source_urls"] = JSON.stringify(lines(form, "source_urls"));
  return rec;
}
