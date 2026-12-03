/**
 * Baseline security headers applied to every response by middleware.
 * The CSP is strict by default; the AdSense origins are added only when ads are enabled (Phase 6).
 */
export interface CspOptions {
  allowAdsense?: boolean;
}

export function buildCsp({ allowAdsense = false }: CspOptions = {}): string {
  const adsenseScript = allowAdsense
    ? " https://pagead2.googlesyndication.com https://adservice.google.com https://www.googletagservices.com"
    : "";
  const adsenseFrame = allowAdsense
    ? " https://googleads.g.doubleclick.net https://tpc.googlesyndication.com https://www.google.com"
    : "";
  return [
    "default-src 'self'",
    `script-src 'self'${adsenseScript}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "font-src 'self'",
    `connect-src 'self'${allowAdsense ? " https://pagead2.googlesyndication.com" : ""}`,
    `frame-src${adsenseFrame || " 'none'"}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    "upgrade-insecure-requests",
  ].join("; ");
}

export function applySecurityHeaders(headers: Headers, opts: CspOptions = {}): void {
  headers.set("Content-Security-Policy", buildCsp(opts));
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  headers.set("Cross-Origin-Opener-Policy", "same-origin");
  headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
}
