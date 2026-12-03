import { describe, expect, it } from "vitest";
import { applySecurityHeaders, buildCsp } from "~/lib/security-headers";

describe("security headers", () => {
  it("default CSP forbids third-party scripts, framing and plugins", () => {
    const csp = buildCsp();
    expect(csp).toContain("script-src 'self';");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain("googlesyndication");
  });

  it("AdSense origins appear only when explicitly enabled", () => {
    expect(buildCsp({ allowAdsense: true })).toContain("https://pagead2.googlesyndication.com");
  });

  it("sets baseline hardening headers", () => {
    const h = new Headers();
    applySecurityHeaders(h);
    expect(h.get("X-Frame-Options")).toBe("DENY");
    expect(h.get("X-Content-Type-Options")).toBe("nosniff");
    expect(h.get("Strict-Transport-Security")).toContain("max-age=");
  });
});
