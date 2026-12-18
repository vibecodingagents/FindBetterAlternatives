import { defineMiddleware } from "astro:middleware";
import { env } from "cloudflare:workers";
import { applySecurityHeaders } from "~/lib/security-headers";
import { isIndexable, wwwRedirect } from "~/lib/site";
import { sessionCookieName, validateSession } from "~/lib/auth/session";
import { hasValidCsrfToken, isSafeMethod, isSameOriginRequest } from "~/lib/auth/csrf";
import { findRedirect } from "~/lib/redirects";
import { serveMedia } from "~/lib/media";
import { adsContext } from "~/lib/monetization/ads";
import { analyticsSettings } from "~/lib/analytics";
import { inConsentRegion, readConsent, requestCountry } from "~/lib/consent";

const isPrivatePath = (p: string) => p === "/admin" || p.startsWith("/admin/") || p.startsWith("/preview/");

function plain(status: number, body: string): Response {
  return new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

export const onRequest = defineMiddleware(async (context, next) => {
  const { request, url, locals } = context;
  const path = url.pathname;
  const toApex = wwwRedirect(url, env.PUBLIC_SITE_URL);
  // 308 keeps the method and body of a form post; GET and HEAD use the classic permanent 301.
  if (toApex)
    return new Response(null, { status: isSafeMethod(request.method) ? 301 : 308, headers: { Location: toApex } });
  const isPrivate = isPrivatePath(path);
  locals.user = null;
  locals.session = null;
  locals.consentRegion = inConsentRegion(requestCountry(request));

  let response: Response;
  if (isPrivate) {
    const secure = url.protocol === "https:";
    const auth = await validateSession(env.DB, context.cookies.get(sessionCookieName(secure))?.value);
    if (auth) {
      locals.session = auth.session;
      // Until the second factor is passed the session grants no permissions: only the MFA step and sign-out work.
      if (auth.mfaPending) locals.mfaPendingUserId = auth.user.id;
      else locals.user = auth.user;
    }
    const isLoginPage = path === "/admin/login/";
    const isMfaStep = path === "/admin/login/mfa/" || path === "/admin/logout/";

    if (!isSafeMethod(request.method)) {
      // ADR-003: every state-changing request must be same-origin, and (once signed in) carry the CSRF token.
      if (!isSameOriginRequest(request, url)) return plain(403, "Cross-origin request blocked.");
      if (!isLoginPage) {
        if (!auth) return plain(401, "Your session has expired. Sign in again.");
        if (!(await hasValidCsrfToken(request, auth.session.csrf_token)))
          return plain(403, "Invalid or missing CSRF token. Reload the page and try again.");
      }
    }
    if (!auth && !isLoginPage) {
      return context.redirect(`/admin/login/?next=${encodeURIComponent(path + url.search)}`, 303);
    }
    if (auth?.mfaPending && !isMfaStep) {
      return context.redirect(`/admin/login/mfa/?next=${encodeURIComponent(path + url.search)}`, 303);
    }
    response = await next();
  } else if (path.startsWith("/media/") && (request.method === "GET" || request.method === "HEAD")) {
    response = (await serveMedia(env.DB, env.MEDIA, path, request)) ?? (await next());
  } else {
    response = await next();
    if (response.status === 404 && request.method === "GET") {
      const r = await findRedirect(env.DB, path);
      if (r) return context.redirect(r.to_path, r.status_code as 301 | 302 | 308);
    }
  }

  // Responses (e.g. redirects) may have immutable headers; copy before decorating.
  const res = new Response(response.body, response);
  // Google origins are allowed only on public pages where they can actually load: AdSense when configured + consent
  // given (or Google's certified consent message handling consent for EEA/UK/Swiss visitors); GA4 when configured and
  // not declined (Consent Mode keeps storage off until the visitor accepts).
  const consent = readConsent(context.cookies);
  const ads = isPrivate ? null : await adsContext(locals, env.DB, consent.ads);
  const allowAdsense = !!ads?.active;
  const allowAnalytics =
    !isPrivate && consent.analytics !== "denied" && (await analyticsSettings(locals, env.DB, env)).enabled;
  applySecurityHeaders(res.headers, { allowAdsense, allowAnalytics, allowConsentMessages: ads?.cmp === "google" });
  if (isPrivate || !isIndexable(env.APP_ENV)) res.headers.set("X-Robots-Tag", "noindex, nofollow");
  if (isPrivate) res.headers.set("Cache-Control", "private, no-store");
  return res;
});
