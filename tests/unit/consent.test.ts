import { describe, expect, it } from "vitest";
import { clearAnalyticsCookies, inConsentRegion, requestCountry, safeNext } from "~/lib/consent";

describe("consent helpers", () => {
  it("expires only Google Analytics cookies, host-only and on every parent domain", () => {
    const req = new Request("https://www.findbetteralternatives.com/", {
      headers: { cookie: "_ga=GA1.1.1; _ga_ABC123=GS1; _gid=x; fba_consent=granted; session=1" },
    });
    const out = clearAnalyticsCookies(req, new URL(req.url));
    expect(out).toContain("_ga=; Max-Age=0; Path=/");
    expect(out).toContain("_ga=; Max-Age=0; Path=/; Domain=findbetteralternatives.com");
    expect(out).toContain("_ga_ABC123=; Max-Age=0; Path=/; Domain=www.findbetteralternatives.com");
    expect(out).toContain("_gid=; Max-Age=0; Path=/");
    expect(out.some((c) => c.startsWith("fba_consent") || c.startsWith("session"))).toBe(false);
    expect(out.some((c) => c.endsWith("Domain=com"))).toBe(false);
  });

  it("only redirects back to same-site public paths", () => {
    expect(safeNext("/categories/?a=1")).toBe("/categories/?a=1");
    expect(safeNext("//evil.example/")).toBe("/");
    expect(safeNext("https://evil.example/")).toBe("/");
    expect(safeNext("/admin/users/")).toBe("/");
  });
});

describe("consent region (EEA, UK, Switzerland)", () => {
  it("covers the EEA, UK and Switzerland but not other countries", () => {
    for (const c of ["DE", "FR", "IE", "NO", "IS", "LI", "GB", "CH", "RE", "gb"]) expect(inConsentRegion(c)).toBe(true);
    for (const c of ["US", "IN", "CA", "AU", "BR", "JP"]) expect(inConsentRegion(c)).toBe(false);
  });
  it("treats an unknown or hidden country as in the region", () => {
    for (const c of [null, undefined, "", "XX", "T1"]) expect(inConsentRegion(c)).toBe(true);
  });
  it("reads the country from Cloudflare's request data or header", () => {
    const withCf = Object.assign(new Request("https://x.test/"), { cf: { country: "de" } });
    expect(requestCountry(withCf)).toBe("DE");
    expect(requestCountry(new Request("https://x.test/", { headers: { "cf-ipcountry": "US" } }))).toBe("US");
    expect(requestCountry(new Request("https://x.test/"))).toBeNull();
  });
});
