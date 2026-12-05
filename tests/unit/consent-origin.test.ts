import { describe, expect, it } from "vitest";
import { isNotCrossSiteRequest } from "~/lib/auth/csrf";

const url = new URL("https://findbetteralternatives.com/consent/");
const req = (headers: Record<string, string>) => new Request(url, { method: "POST", headers });

describe("consent form origin check", () => {
  it("accepts the visitor's own click, including when privacy tools strip the headers", () => {
    expect(isNotCrossSiteRequest(req({ origin: url.origin, "sec-fetch-site": "same-origin" }), url)).toBe(true);
    expect(isNotCrossSiteRequest(req({}), url)).toBe(true);
    expect(isNotCrossSiteRequest(req({ origin: "null" }), url)).toBe(true);
    expect(isNotCrossSiteRequest(req({ "sec-fetch-site": "none" }), url)).toBe(true);
  });

  it("rejects posts that a browser marks as coming from another site", () => {
    expect(isNotCrossSiteRequest(req({ origin: "https://evil.example" }), url)).toBe(false);
    expect(isNotCrossSiteRequest(req({ origin: "null", "sec-fetch-site": "cross-site" }), url)).toBe(false);
    expect(isNotCrossSiteRequest(req({ "sec-fetch-site": "same-site" }), url)).toBe(false);
  });
});
