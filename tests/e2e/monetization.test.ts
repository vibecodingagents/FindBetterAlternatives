import { describe, expect, it } from "vitest";
import { BASE, Client } from "./client";
import { admin, create, publishedApp, versionOf } from "./flows";

const run = `${Date.now().toString(36)}m`;
const iso = (h: number) => new Date(Date.now() + h * 3600_000).toISOString().slice(0, 16);

describe("monetization over HTTP", () => {
  it("redirects /go/ server-side, labels sponsored units and hides paused campaigns", async () => {
    const c = await admin();
    const { catSlug, catId, swSlug } = await publishedApp(c, run);
    const anon = new Client();

    const go = await anon.req(`/go/${swSlug}/?from=profile`);
    expect(go.res.status).toBe(302);
    expect(go.res.headers.get("location")).toBe(`https://${swSlug}.example.com/`);
    expect(go.res.headers.get("cache-control")).toBe("no-store");
    expect(go.res.headers.get("x-robots-tag")).toContain("noindex");
    expect((await anon.req("/go/does-not-exist/")).res.status).toBe(404);
    // The destination never comes from the request.
    expect((await anon.req(`/go/${swSlug}/?to=https://evil.example`)).res.headers.get("location")).not.toContain(
      "evil",
    );
    const profile = await anon.req(`/software/${swSlug}/`);
    expect(profile.text).toContain(`href="/go/${swSlug}/?from=profile"`);

    // Advertiser + campaign targeting the new category page.
    const adv = await c.req("/admin/monetization/advertisers/", {
      method: "POST",
      form: { name: `Acme ${run}`, contact_email: "ads@acme.example", notes: "", _csrf: await c.csrf() },
    });
    expect(adv.res.status).toBe(200);
    const newPage = await c.req("/admin/monetization/promotions/new/");
    const advertiserId = newPage.text.match(new RegExp(`<option value="(\\d+)"[^>]*>Acme ${run}<`))?.[1] ?? "";
    expect(advertiserId).not.toBe("");
    const edit = await create(c, "/admin/monetization/promotions/new/", {
      advertiser_id: advertiserId,
      placement: "category_feature",
      target_category_id: catId,
      headline: `Sponsored headline ${run}`,
      body: "Short promotional text.",
      destination_url: "https://acme.example.com/landing",
      disclosure_label: "Sponsored",
      start_at: iso(-1),
      end_at: iso(24),
      paid_status: "paid",
      payment_reference: `INV-${run}`,
      priority: "0",
    });
    expect(edit).toMatch(/^\/admin\/monetization\/promotions\/\d+\/$/);
    const promoId = edit.match(/(\d+)\/$/)?.[1] ?? "";

    // Draft campaign: not public.
    expect((await anon.req(`/categories/${catSlug}/`)).text).not.toContain(`Sponsored headline ${run}`);
    expect((await anon.req(`/go/promo/${promoId}/`)).res.status).toBe(404);

    const setStatus = async (op: string) => {
      const page = await c.req(edit);
      const r = await c.req(edit, {
        method: "POST",
        form: { op, version: versionOf(page.text), _csrf: await c.csrf() },
      });
      expect(r.res.status, r.text.match(/role="alert"[^]*?<\/div>/)?.[0]).toBe(200);
    };
    await setStatus("active");
    const cat = await anon.req(`/categories/${catSlug}/`);
    expect(cat.text).toContain(`Sponsored headline ${run}`);
    expect(cat.text).toMatch(/>\s*Sponsored\s*</);
    expect(cat.text).toContain(`/go/promo/${promoId}/`);
    expect(cat.text).toContain('rel="sponsored noopener noreferrer"');
    const promo = await anon.req(`/go/promo/${promoId}/?from=category`);
    expect(promo.res.status).toBe(302);
    expect(promo.res.headers.get("location")).toBe("https://acme.example.com/landing");

    await setStatus("paused");
    expect((await anon.req(`/categories/${catSlug}/`)).text).not.toContain(`Sponsored headline ${run}`);
    expect((await anon.req(`/go/promo/${promoId}/`)).res.status).toBe(404);

    const overview = await c.req("/admin/monetization/");
    expect(overview.res.status).toBe(200);
  });

  it("serves ads.txt as plain text and records consent choices same-origin only", async () => {
    const ads = await fetch(`${BASE}/ads.txt`);
    expect(ads.status).toBe(200);
    expect(ads.headers.get("content-type")).toContain("text/plain");
    const body = await ads.text();
    expect(body === "" || /^google\.com, pub-\d{16}, DIRECT, f08c47fec0942fa0\n$/.test(body)).toBe(true);

    // Consent cookies themselves are covered in analytics.test.ts (they are only set for purposes in use).
    const anon = new Client();
    const ok = await anon.req("/consent/", { method: "POST", form: { choice: "all", next: "/categories/" } });
    expect(ok.res.status).toBe(303);
    expect(ok.res.headers.get("location")).toBe("/categories/");
    const evil = await anon.req("/consent/", {
      method: "POST",
      form: { choice: "granted", next: "//evil.example/" },
    });
    expect(evil.res.headers.get("location")).toBe("/");
    const cross = await new Client().req("/consent/", {
      method: "POST",
      form: { choice: "granted" },
      crossOrigin: true,
    });
    expect(cross.res.status).toBe(403);
  });

  it("keeps monetization admin behind login", async () => {
    const anon = new Client();
    const r = await anon.req("/admin/monetization/affiliates/");
    expect(r.res.status).toBe(303);
  });
});
