import { timingSafeEqual } from "./crypto";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export const isSafeMethod = (method: string): boolean => SAFE_METHODS.has(method.toUpperCase());

/**
 * Same-origin check for state-changing requests (ADR-003). Requires an Origin header that matches
 * the request origin, or failing that a `Sec-Fetch-Site: same-origin` header.
 */
export function isSameOriginRequest(request: Request, url: URL): boolean {
  const origin = request.headers.get("origin");
  if (origin) return origin === url.origin;
  return request.headers.get("sec-fetch-site") === "same-origin";
}

/**
 * Lenient check for low-risk public forms (cookie consent): rejects only requests a modern browser marks as coming
 * from another site. Allows requests whose Origin / Sec-Fetch-Site headers were stripped by a privacy extension or an
 * older browser, so the visitor's own click is never refused. Admin requests keep the strict check above.
 */
export function isNotCrossSiteRequest(request: Request, url: URL): boolean {
  const origin = request.headers.get("origin");
  if (origin && origin !== "null" && origin !== url.origin) return false;
  const site = request.headers.get("sec-fetch-site");
  return site !== "cross-site" && site !== "same-site";
}

/** Synchronizer-token check: form field `_csrf` or header `X-CSRF-Token`. */
export async function hasValidCsrfToken(request: Request, expected: string): Promise<boolean> {
  const header = request.headers.get("x-csrf-token");
  if (header) return timingSafeEqual(header, expected);
  const type = request.headers.get("content-type") ?? "";
  if (type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data")) {
    try {
      const form = await request.clone().formData();
      const token = form.get("_csrf");
      return typeof token === "string" && timingSafeEqual(token, expected);
    } catch {
      return false;
    }
  }
  return false;
}
