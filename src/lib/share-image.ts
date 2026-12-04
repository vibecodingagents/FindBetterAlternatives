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

/** Rules for an editor-chosen share image: formats every major platform reads, big enough for a large card. */
export const CUSTOM_SHARE_MIMES = ["image/jpeg", "image/png"] as const;
export const CUSTOM_SHARE_MIN_WIDTH = 600;
export const CUSTOM_SHARE_MIN_HEIGHT = 315;
const MIN_RATIO = 1.5;
const MAX_RATIO = 2.1;

export interface ShareMediaInfo {
  mime: string;
  width: number | null;
  height: number | null;
}

/** Why an image can't be a share image, or null if it can. */
export function shareImageProblem(m: ShareMediaInfo | null): string | null {
  if (!m) return "That image was not found in the media library.";
  if (!(CUSTOM_SHARE_MIMES as readonly string[]).includes(m.mime))
    return "Use a JPEG or PNG image; some platforms don't show WebP, GIF or AVIF previews.";
  if (!m.width || !m.height) return "This image's size is unknown. Upload it again as a JPEG or PNG.";
  if (m.width < CUSTOM_SHARE_MIN_WIDTH || m.height < CUSTOM_SHARE_MIN_HEIGHT)
    return `The image is ${m.width}×${m.height}px; use at least ${CUSTOM_SHARE_MIN_WIDTH}×${CUSTOM_SHARE_MIN_HEIGHT}px (1200×630px is best).`;
  const ratio = m.width / m.height;
  if (ratio < MIN_RATIO || ratio > MAX_RATIO)
    return `The image is ${m.width}×${m.height}px; use a wide image close to 1200×630px so platforms don't crop it.`;
  return null;
}

export interface CustomShareImage {
  url: string;
  alt: string;
  mime: string;
  width: number | null;
  height: number | null;
}

/** Turns a media path (e.g. "/media/2026/12/x.jpg") into an absolute share image on the serving origin. */
export function customShareImage(m: { path: string; alt: string } & ShareMediaInfo, origin: string): CustomShareImage {
  return { url: new URL(m.path, origin).href, alt: m.alt, mime: m.mime, width: m.width, height: m.height };
}

/**
 * The editor-chosen share image of a page, product, category or comparison, if it still meets the rules;
 * null means "use the default card".
 */
export function recordShareImage(
  rec: {
    og_key?: string | null;
    og_alt?: string | null;
    og_mime?: string | null;
    og_width?: number | null;
    og_height?: number | null;
  },
  origin: string,
): CustomShareImage | null {
  if (!rec.og_key || !rec.og_mime) return null;
  const info = { mime: rec.og_mime, width: rec.og_width ?? null, height: rec.og_height ?? null };
  if (shareImageProblem(info)) return null;
  return customShareImage({ path: `/media/${rec.og_key}`, alt: rec.og_alt ?? "", ...info }, origin);
}
