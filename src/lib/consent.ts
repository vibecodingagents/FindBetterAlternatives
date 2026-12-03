import type { AstroCookies } from "astro";
import { CONSENT_COOKIE } from "./monetization/ads";

/**
 * First-party consent, one cookie per purpose so each can be accepted or withdrawn separately:
 *   fba_consent   → advertising (AdSense)
 *   fba_analytics → analytics (GA4 / Tag Manager)
 * Values are "granted" or "denied"; a missing cookie means the visitor has not chosen yet.
 */
export const ANALYTICS_COOKIE = "fba_analytics";
export type Choice = "granted" | "denied" | undefined;
export type Purpose = "ads" | "analytics";

const COOKIE: Record<Purpose, string> = { ads: CONSENT_COOKIE, analytics: ANALYTICS_COOKIE };
const MAX_AGE = 180 * 86_400;

const read = (v: string | undefined): Choice => (v === "granted" || v === "denied" ? v : undefined);

export function readConsent(cookies: AstroCookies): Record<Purpose, Choice> {
  return { ads: read(cookies.get(CONSENT_COOKIE)?.value), analytics: read(cookies.get(ANALYTICS_COOKIE)?.value) };
}

export function writeConsent(cookies: AstroCookies, purpose: Purpose, granted: boolean, secure: boolean) {
  cookies.set(COOKIE[purpose], granted ? "granted" : "denied", {
    path: "/",
    maxAge: MAX_AGE,
    sameSite: "lax",
    secure,
    httpOnly: true,
  });
}

/**
 * Expires Google Analytics cookies (_ga, _ga_<id>, _gid, _gat…) when analytics consent is withdrawn. GA sets them on
 * the highest domain it can, so they are cleared host-only and for every parent domain (browsers ignore deletions
 * for public suffixes).
 */
export function clearAnalyticsCookies(request: Request, url: URL): string[] {
  const names = (request.headers.get("cookie") ?? "")
    .split(";")
    .map((c) => c.split("=")[0]?.trim() ?? "")
    .filter((n) => /^(_ga|_ga_[A-Z0-9]+|_gid|_gat.*|_gcl_.*)$/.test(n));
  const labels = url.hostname.split(".");
  const domains = labels.slice(0, -1).map((_, i) => labels.slice(i).join("."));
  return names.flatMap((n) => [
    `${n}=; Max-Age=0; Path=/`,
    ...domains.map((d) => `${n}=; Max-Age=0; Path=/; Domain=${d}`),
  ]);
}

/** Only same-site relative paths outside admin may be used as the post-consent redirect. */
export const safeNext = (next: string): string =>
  /^\/(?!\/)[^\\\s]*$/.test(next) && !next.startsWith("/admin") ? next : "/";
