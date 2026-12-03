import { describe, expect, it } from "vitest";
import { buildRobotsTxt } from "~/lib/robots";
import { isIndexable } from "~/lib/site";

describe("robots.txt", () => {
  it("blocks all crawling outside production", () => {
    expect(buildRobotsTxt("staging", "https://staging.example.com")).toBe("User-agent: *\nDisallow: /\n");
    expect(buildRobotsTxt("local", "http://localhost")).toContain("Disallow: /\n");
  });

  it("allows public pages in production but hides admin, preview and outbound redirects", () => {
    const txt = buildRobotsTxt("production", "https://findbetteralternatives.com");
    expect(txt).not.toMatch(/^Disallow: \/$/m);
    for (const p of ["/admin/", "/api/", "/preview/", "/go/", "/search/"]) expect(txt).toContain(`Disallow: ${p}`);
    expect(txt).toContain("Sitemap: https://findbetteralternatives.com/sitemap.xml");
  });

  it("only production is indexable", () => {
    expect(isIndexable("production")).toBe(true);
    expect(isIndexable("staging")).toBe(false);
    expect(isIndexable("")).toBe(false);
  });
});
