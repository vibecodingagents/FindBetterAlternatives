/**
 * Baseline security headers applied to every response by middleware.
 * The CSP is strict by default. Google origins are added per response, only on public pages where the visitor accepted
 * that purpose and it is configured: AdSense (advertising) and GA4 / Tag Manager (analytics).
 * Cloudflare Web Analytics (cookieless, injected by Cloudflare at the edge) is allowed on every page.
 */
export interface CspOptions {
  allowAdsense?: boolean;
  allowAnalytics?: boolean;
  /** Google's certified consent message (AdSense Privacy & messaging), for EEA/UK/Swiss visitors. */
  allowConsentMessages?: boolean;
}

export function buildCsp({
  allowAdsense = false,
  allowAnalytics = false,
  allowConsentMessages = false,
}: CspOptions = {}): string {
  const fc = allowAdsense && allowConsentMessages ? " https://fundingchoicesmessages.google.com" : "";
  // *.adtrafficquality.google is Google's ad-quality (spam and fraud) check that the AdSense loader runs.
  const adsenseScript = allowAdsense
    ? ` https://pagead2.googlesyndication.com https://adservice.google.com https://www.googletagservices.com https://*.adtrafficquality.google${fc}`
    : "";
  const adsenseFrame = allowAdsense
    ? ` https://googleads.g.doubleclick.net https://tpc.googlesyndication.com https://www.google.com https://*.adtrafficquality.google${fc}`
    : "";
  const adsenseConnect = allowAdsense
    ? ` https://pagead2.googlesyndication.com https://*.adtrafficquality.google${fc}`
    : "";
  // Google's documented CSP for GA4 / Tag Manager (wildcards cover regional collection endpoints).
  const analyticsScript = allowAnalytics ? " https://*.googletagmanager.com" : "";
  const analyticsConnect = allowAnalytics
    ? " https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com"
    : "";
  // Cloudflare Web Analytics beacon: script from static.cloudflareinsights.com, reports to cloudflareinsights.com.
  const cfScript = " https://static.cloudflareinsights.com";
  const cfConnect = " https://cloudflareinsights.com";
  return [
    "default-src 'self'",
    `script-src 'self'${cfScript}${adsenseScript}${analyticsScript}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    `font-src 'self'${fc ? " https://fonts.gstatic.com" : ""}`,
    `connect-src 'self'${cfConnect}${adsenseConnect}${analyticsConnect}`,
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
