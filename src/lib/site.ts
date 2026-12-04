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
 * The www host permanently redirects to the site's canonical host (from PUBLIC_SITE_URL), keeping path and query, so
 * each page has a single address. Returns the redirect target, or null when no redirect applies.
 */
export function wwwRedirect(url: URL, siteUrl: string | undefined): string | null {
  if (!siteUrl) return null;
  let canonical: URL;
  try {
    canonical = new URL(siteUrl);
  } catch {
    return null;
  }
  if (canonical.hostname.startsWith("www.") || url.hostname !== `www.${canonical.hostname}`) return null;
  return `${canonical.origin}${url.pathname}${url.search}`;
}

/** Only production may be indexed; every other environment sends noindex. */
export function isIndexable(appEnv: string): boolean {
  return appEnv === "production";
}
