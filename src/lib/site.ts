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

/** Only production may be indexed; every other environment sends noindex. */
export function isIndexable(appEnv: string): boolean {
  return appEnv === "production";
}
