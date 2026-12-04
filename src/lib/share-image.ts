/**
 * Social share images (Open Graph / X cards). Static 1200×630 JPEGs in public/og/, made by
 * scripts/share-images/render.cjs. They show only the site's own branding, never third-party logos.
 */
export const SHARE_IMAGE_KINDS = ["default", "alternatives", "compare", "categories"] as const;
export type ShareImageKind = (typeof SHARE_IMAGE_KINDS)[number];

/** Bump together with CARD_VERSION in the render script so platforms fetch a redesigned card. */
export const SHARE_IMAGE_VERSION = 1;
export const SHARE_IMAGE_WIDTH = 1200;
export const SHARE_IMAGE_HEIGHT = 630;

const ALT: Record<ShareImageKind, string> = {
  default: "FindBetterAlternatives: find better software alternatives",
  alternatives: "FindBetterAlternatives: alternatives worth switching to",
  compare: "FindBetterAlternatives: compare software side by side",
  categories: "FindBetterAlternatives: software by category",
};

/**
 * Absolute URL of a share card. Uses the origin that served the page, so previews work on staging and
 * preview deployments as well as on the production domain.
 */
export function shareImage(kind: ShareImageKind, origin: string): { url: string; alt: string } {
  return {
    url: new URL(`/og/${kind}-v${SHARE_IMAGE_VERSION}.jpg`, origin).href,
    alt: ALT[kind],
  };
}
