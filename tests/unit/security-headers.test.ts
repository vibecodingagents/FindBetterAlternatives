import { describe, expect, it } from "vitest";
import { applySecurityHeaders, buildCsp } from "~/lib/security-headers";

describe("security headers", () => {
  it("default CSP forbids third-party scripts, framing and plugins", () => {
    const csp = buildCsp();
    expect(csp).toContain("script-src 'self' https://static.cloudflareinsights.com;");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain("googlesyndication");
  });

  it("AdSense origins appear only when explicitly enabled", () => {
    expect(buildCsp({ allowAdsense: true })).toContain("https://pagead2.googlesyndication.com");
  });

  it("Google's consent message origin appears only with AdSense in EEA/UK/Swiss mode", () => {
    expect(buildCsp({ allowAdsense: true })).not.toContain("fundingchoicesmessages");
    expect(buildCsp({ allowConsentMessages: true })).not.toContain("fundingchoicesmessages");
    const csp = buildCsp({ allowAdsense: true, allowConsentMessages: true });
    const directive = (name: string) => csp.split("; ").find((d) => d.startsWith(name)) ?? "";
    for (const d of ["script-src", "frame-src", "connect-src"])
      expect(directive(d)).toContain("https://fundingchoicesmessages.google.com");
    expect(directive("script-src")).not.toContain("unsafe-inline");
  });

  it("GA4 / Tag Manager origins appear only when analytics is allowed", () => {
    expect(buildCsp()).not.toContain("googletagmanager");
    const csp = buildCsp({ allowAnalytics: true });
    expect(csp).toContain("script-src 'self' https://static.cloudflareinsights.com https://*.googletagmanager.com;");
    expect(csp).toContain("https://*.google-analytics.com");
    expect(csp).not.toContain("googlesyndication");
    const scriptSrc = csp.split("; ").find((d) => d.startsWith("script-src")) ?? "";
    expect(scriptSrc).not.toContain("unsafe-inline"); // inline scripts stay blocked; the bootstrap is a file
    expect(scriptSrc).not.toContain("unsafe-eval");
  });

  it("always allows the cookieless Cloudflare Web Analytics beacon", () => {
    const csp = buildCsp();
    const directive = (name: string) => csp.split("; ").find((d) => d.startsWith(name)) ?? "";
    expect(directive("script-src")).toContain("https://static.cloudflareinsights.com");
    expect(directive("connect-src")).toContain("https://cloudflareinsights.com");
    expect(directive("script-src")).not.toContain("unsafe-inline");
  });

  it("sets baseline hardening headers", () => {
    const h = new Headers();
    applySecurityHeaders(h);
    expect(h.get("X-Frame-Options")).toBe("DENY");
    expect(h.get("X-Content-Type-Options")).toBe("nosniff");
    expect(h.get("Strict-Transport-Security")).toContain("max-age=");
  });
});
