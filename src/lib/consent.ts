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
    // Readable by the banner script so a page opened before the choice (another tab, or one restored by Back) can
    // hide its stale banner. The value is only "granted"/"denied"; nothing here is secret.
    httpOnly: false,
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

/**
 * Google requires a Google-certified consent tool (IAB TCF) before showing ads to visitors in the European Economic
 * Area, the UK and Switzerland. Includes EU outermost regions that have their own country codes.
 */
const CONSENT_REGION = new Set(
  (
    "AT BE BG HR CY CZ DK EE FI FR DE GR IE IT LV LT LU MT NL PL PT RO SK SI ES SE " + // EU
    "GF GP MQ RE YT MF AX " + // EU outermost regions / Åland
    "IS LI NO " + // rest of the EEA
    "GB CH"
  ).split(/\s+/),
);

/** Visitor country from Cloudflare (request.cf, or the CF-IPCountry header). */
export function requestCountry(request: Request): string | null {
  const cf = (request as Request & { cf?: { country?: unknown } }).cf;
  const c = typeof cf?.country === "string" ? cf.country : request.headers.get("cf-ipcountry");
  return c ? c.toUpperCase() : null;
}

/** True for the EEA, UK and Switzerland, and (to be safe) when the country is unknown or hidden (XX, Tor). */
export function inConsentRegion(country: string | null | undefined): boolean {
  if (!country || country === "XX" || country === "T1") return true;
  return CONSENT_REGION.has(country.toUpperCase());
}

/** Only same-site relative paths outside admin may be used as the post-consent redirect. */
export const safeNext = (next: string): string =>
  /^\/(?!\/)[^\\\s]*$/.test(next) && !next.startsWith("/admin") ? next : "/";
