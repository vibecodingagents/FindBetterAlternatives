/** Search-result titles. Google shows roughly 60 characters, so titles are built to fit that where they can. */
export const TITLE_MAX = 60;

/**
 * The full `<title>`: the page title plus " | {site}" when that still fits in {@link TITLE_MAX} characters.
 * A longer page title is used on its own, so the words that describe the page are not cut off in results.
 */
export function fullPageTitle(title: string, siteName: string, max = TITLE_MAX): string {
  const t = title.trim();
  if (!t || t === siteName) return siteName;
  const withSite = `${t} | ${siteName}`;
  return withSite.length <= max ? withSite : t;
}

/**
 * The automatic title of a software profile when the editor has not set an SEO title. It names the product and what
 * the profile covers, and deliberately leaves out "alternatives" so it does not compete with the product's own
 * alternatives page. The longest wording that fits in {@link TITLE_MAX} characters is used.
 */
export function softwareAutoTitle(name: string, max = TITLE_MAX): string {
  const n = name.trim();
  const options = [
    `${n}: Features, Pricing Model and Platforms`,
    `${n}: Features and Pricing Model`,
    `${n}: Features and Pricing`,
  ];
  return options.find((o) => o.length <= max) ?? n;
}
