import { describe, expect, it } from "vitest";
import { clearAnalyticsCookies, safeNext } from "~/lib/consent";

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
