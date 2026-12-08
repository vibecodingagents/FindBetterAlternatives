/** Slug, URL and identity normalisation shared by the CMS editor and the bulk importer. */
export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const MAX_SLUG = 80;

export function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\+/g, " plus ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG)
    .replace(/-+$/g, "");
}

export const isValidSlug = (s: string): boolean => s.length > 0 && s.length <= MAX_SLUG && SLUG_RE.test(s);

/**
 * Accepts only absolute http(s) URLs without embedded credentials. Returns the normalised URL or null.
 * Rejects javascript:, data:, file:, protocol-relative and other schemes (XSS / open-redirect guard).
 */
export function safeHttpUrl(input: string | null | undefined): string | null {
  if (!input) return null;
  const v = input.trim();
  if (!v || v.length > 2048 || /[\s<>"]/.test(v)) return null;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password) return null;
  if (!u.hostname.includes(".") || u.hostname.endsWith(".")) return null;
  return u.href;
}

/** Internal path (`/foo/`) or safe absolute URL — for CTA buttons and links in rich text. */
export function safeHref(input: string): string | null {
  const v = input.trim();
  if (v.startsWith("/") && !v.startsWith("//") && !/[\s\\<>"]/.test(v) && v.length <= 500) return v;
  return safeHttpUrl(v);
}

/** Lowercase, diacritics stripped, alphanumerics only. "Monday.com" → "mondaycom", "Notion App" → "notion". */
export function normalizeName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\b(app|inc|llc|ltd|software|the)\b/g, "")
    .replace(/[^a-z0-9]/g, "");
}

/**
 * Hosts that serve many distinct products under one domain; for these the first path segments
 * are part of the identity (adobe.com/products/photoshop vs adobe.com/products/illustrator).
 */
const MULTI_PRODUCT_HOSTS = new Set([
  "adobe.com",
  "microsoft.com",
  "google.com",
  "apple.com",
  "blackmagicdesign.com",
  "atlassian.com",
  "zoho.com",
  "jetbrains.com",
  "amazon.com",
  "aws.amazon.com",
  "salesforce.com",
  "oracle.com",
  "ibm.com",
  "github.com",
  "figma.com",
  "proton.me",
  "freshworks.com",
  "autodesk.com",
]);

/**
 * True when the URL points at one product on a shared company website (adobe.com/products/…, a subdomain such as
 * developer.apple.com): such pages usually carry the company's icon, not the product's.
 */
export function isSharedCompanyUrl(url: string | null | undefined): boolean {
  const safe = safeHttpUrl(url);
  if (!safe) return false;
  const host = new URL(safe).hostname.toLowerCase().replace(/^www\./, "");
  if (MULTI_PRODUCT_HOSTS.has(host)) return (normalizeDomain(safe) ?? host).includes("/");
  return [...MULTI_PRODUCT_HOSTS].some((h) => host.endsWith(`.${h}`));
}

export function normalizeDomain(url: string | null | undefined): string | null {
  const safe = safeHttpUrl(url);
  if (!safe) return null;
  const u = new URL(safe);
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  if (!MULTI_PRODUCT_HOSTS.has(host)) return host;
  const segs = u.pathname
    .split("/")
    .filter(Boolean)
    .map((s) => s.toLowerCase().replace(/\.(html?|php|aspx?)$/, ""))
    .filter((s) => !/^[a-z]{2}(-[a-z]{2})?$/.test(s)) // drop locale segments like en-us
    .slice(0, 2);
  return segs.length ? `${host}/${segs.join("/")}` : host;
}

/** Top-level paths owned by the application; general CMS pages may not use these slugs. */
export const RESERVED_ROOT_SLUGS = new Set([
  "admin",
  "api",
  "preview",
  "software",
  "alternatives",
  "compare",
  "categories",
  "guides",
  "collections",
  "sponsored",
  "search",
  "go",
  "media",
  "healthz",
  "sitemap",
  "robots",
  "ads",
  "free-alternatives",
  "open-source",
  "home",
  "consent",
  "inquiry",
  "_astro",
  "ai-tools",
]);
