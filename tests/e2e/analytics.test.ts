import { afterAll, describe, expect, it } from "vitest";
import { BASE, Client } from "./client";
import { admin, versionOf } from "./flows";

/**
 * GA4 (Consent Mode: cookieless before a choice, full after Accept, absent after Decline), Tag Manager (only after
 * Accept) and the AdSense loader (only after advertising consent), all configured in admin.
 */
async function saveAnalytics(c: Client, form: Record<string, string>) {
  const page = await c.req("/admin/settings/analytics/");
  const r = await c.req("/admin/settings/analytics/", {
    method: "POST",
    form: { ...form, version: versionOf(page.text), _csrf: await c.csrf("/admin/settings/analytics/") },
  });
  expect(r.res.status, r.text.match(/role="alert"[^]*?<\/div>/)?.[0]).toBe(200);
}

async function saveAdsense(c: Client, publisherId: string, enabled: boolean) {
  const page = await c.req("/admin/monetization/ads/");
  const version = page.text.match(/name="op" value="adsense"[^]*?name="version" value="(\d*)"/)?.[1] ?? "";
  const form: Record<string, string> = { op: "adsense", version, publisher_id: publisherId, _csrf: await c.csrf() };
  if (enabled) form["enabled"] = "1";
  const r = await c.req("/admin/monetization/ads/", { method: "POST", form });
  expect(r.res.status, r.text.match(/role="alert"[^]*?<\/div>/)?.[0]).toBe(200);
}

const csp = (res: Response) => res.headers.get("content-security-policy") ?? "";
let root: Client | null = null;

afterAll(async () => {
  // Leave the shared local database as other suites expect it: analytics and ads off.
  if (!root) return;
  await saveAnalytics(root, { ga4_id: "", gtm_id: "" });
  await saveAdsense(root, "", false);
});

describe("analytics and ads loading over HTTP", () => {
  it("loads GA4 in Consent Mode before a choice, Tag Manager only after Accept, nothing after Decline or in admin", async () => {
    root = await admin();
    // Test IDs only (local database); real IDs are entered by the owner in admin.
    await saveAnalytics(root, { ga4_id: "G-TEST123456", gtm_id: "GTM-TEST12", enabled: "1" });

    const anon = new Client();
    const before = await anon.req("/");
    expect(before.text).toContain('aria-label="Cookie consent"');
    expect(before.text).toContain("Google Analytics");
    // No choice yet: GA4 loads with storage denied (no cookies); Tag Manager does not load.
    expect(before.text).toMatch(/<script src="\/analytics-init\.js" data-ga4="G-TEST123456" data-consent="denied"/);
    expect(before.text).not.toContain("GTM-TEST12");
    expect(before.text).toContain('src="https://www.googletagmanager.com/gtag/js?id=G-TEST123456"');
    expect(csp(before.res)).toContain("https://*.googletagmanager.com");
    expect(before.res.headers.getSetCookie().some((c) => c.startsWith("_ga"))).toBe(false);
    expect(before.text).toContain('href="/consent/"'); // footer "Cookie settings"
    // The helper that hides a stale banner (another tab, a page restored with Back) once the choice is made.
    expect(before.text).toContain('data-cookies="fba_analytics"');
    expect(before.text).toContain('<script src="/consent-banner.js" defer></script>');
    expect((await anon.req("/consent-banner.js")).res.status).toBe(200);
    // On the "not found" page the banner returns the visitor to the address they asked for, not to /404/.
    const missing = await anon.req("/no-such-page-xyz/?a=1");
    expect(missing.text).toContain('name="next" value="/no-such-page-xyz/?a=1"');

    // A forged post from another site cannot record a choice (Astro's origin check rejects it first).
    const forged = await anon.req("/consent/", {
      method: "POST",
      form: { choice: "all", next: "/categories/" },
      crossOrigin: true,
    });
    expect(forged.res.status).toBe(403);
    expect(anon.cookies.get("fba_analytics")).toBeUndefined();

    const accept = await anon.req("/consent/", { method: "POST", form: { choice: "all", next: "/categories/" } });
    // ...but the visitor's own click is never refused, even when a privacy tool strips the Origin header.
    const stripped = await fetch(`${BASE}/consent/`, {
      method: "POST",
      body: new URLSearchParams({ choice: "all", next: "/" }),
      redirect: "manual",
    });
    expect(stripped.status).toBe(303);
    expect(stripped.headers.getSetCookie().some((c) => c.startsWith("fba_analytics=granted"))).toBe(true);
    // Readable by the banner script (the value is only the choice).
    expect(stripped.headers.getSetCookie().find((c) => c.startsWith("fba_analytics="))).not.toMatch(/HttpOnly/i);
    expect(accept.res.status).toBe(303);
    expect(anon.cookies.get("fba_analytics")).toBe("granted");

    const after = await anon.req("/categories/");
    expect(after.text).toMatch(
      /<script src="\/analytics-init\.js" data-ga4="G-TEST123456" data-gtm="GTM-TEST12" data-consent="granted"/,
    );
    expect(after.text).toContain('src="https://www.googletagmanager.com/gtag/js?id=G-TEST123456"');
    expect(after.text).not.toContain('aria-label="Cookie consent"');
    expect(csp(after.res)).toContain("https://*.googletagmanager.com");
    expect(csp(after.res)).toContain("https://*.google-analytics.com");
    expect((await anon.req("/analytics-init.js")).res.status).toBe(200);

    // Admin pages never load analytics, even for a signed-in user who accepted it.
    root.cookies.set("fba_analytics", "granted");
    const adminPage = await root.req("/admin/");
    expect(adminPage.text).not.toContain("analytics-init.js");
    expect(csp(adminPage.res)).not.toContain("googletagmanager");

    // Withdrawing consent stops loading and expires GA cookies.
    const settings = await anon.req("/consent/");
    expect(settings.res.status).toBe(200);
    expect(settings.text).toMatch(/id="consent-analytics"[^>]*checked/);
    anon.cookies.set("_ga", "GA1.1.123.456");
    const withdraw = await anon.req("/consent/", { method: "POST", form: { choice: "custom", next: "/" } });
    expect(withdraw.res.status).toBe(303);
    expect(withdraw.res.headers.getSetCookie().some((c) => c.startsWith("_ga=; Max-Age=0"))).toBe(true);
    expect(anon.cookies.get("fba_analytics")).toBe("denied");
    const off = await anon.req("/");
    expect(off.text).not.toContain("analytics-init.js");
    expect(off.text).not.toContain("googletagmanager.com/gtag");
    expect(csp(off.res)).not.toContain("googletagmanager");
    expect(off.text).not.toContain('aria-label="Cookie consent"');
  });

  it("loads the AdSense script only with advertising consent", async () => {
    root ??= await admin();
    await saveAdsense(root, "ca-pub-0000000000000000", true);
    const slot = await root.req("/admin/monetization/ads/", {
      method: "POST",
      form: {
        op: "slot",
        placement: "software_sidebar",
        slot_id: "1234567890",
        format: "auto",
        min_height: "250",
        enabled: "1",
        _csrf: await root.csrf(),
      },
    });
    expect(slot.res.status).toBe(200);

    const anon = new Client();
    const before = await anon.req("/");
    expect(before.text).toContain("Google ads");
    expect(before.text).not.toContain("adsbygoogle.js");
    await anon.req("/consent/", { method: "POST", form: { choice: "custom", ads: "1", next: "/" } });
    expect(anon.cookies.get("fba_consent")).toBe("granted");
    expect(anon.cookies.get("fba_analytics")).toBe("denied");
    const after = await anon.req("/");
    expect(after.text).toContain(
      'src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-0000000000000000"',
    );
    expect(after.text).toContain('src="/ads-init.js"');
    expect(after.text).not.toContain("analytics-init.js");
    expect(csp(after.res)).toContain("https://pagead2.googlesyndication.com");
    expect(csp(after.res)).not.toContain("googletagmanager");
  });
});
