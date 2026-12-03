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
