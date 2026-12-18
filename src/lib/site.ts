/**
 * Static site defaults. Branding, navigation and footer move to the CMS (`site_settings`) in Phase 3;
 * these values are the fallback used before any settings exist.
 */
export const SITE = {
  name: "FindBetterAlternatives",
  tagline: "Compare software, discover free alternatives, and switch with confidence.",
  defaultDescription:
    "Independent, editorially reviewed software alternatives and side-by-side comparisons, with sources and last-verified dates.",
} as const;

export type AppEnv = "local" | "staging" | "production";

/**
 * The www host, and plain-HTTP requests to the site's own hosts, permanently redirect to the canonical HTTPS address
 * (from PUBLIC_SITE_URL), keeping path and query, so each page has a single address and the admin sign-in is never
 * served over an unencrypted connection. Returns the redirect target, or null when no redirect applies.
 */
export function wwwRedirect(url: URL, siteUrl: string | undefined): string | null {
  if (!siteUrl) return null;
  let canonical: URL;
  try {
    canonical = new URL(siteUrl);
  } catch {
    return null;
  }
  const target = `${canonical.origin}${url.pathname}${url.search}`;
  const ownHost = url.hostname === canonical.hostname || url.hostname === `www.${canonical.hostname}`;
  if (ownHost && canonical.protocol === "https:" && url.protocol === "http:") return target;
  if (canonical.hostname.startsWith("www.") || url.hostname !== `www.${canonical.hostname}`) return null;
  return target;
}

/** Only production may be indexed; every other environment sends noindex. */
export function isIndexable(appEnv: string): boolean {
  return appEnv === "production";
}
