import { describe, expect, it } from "vitest";
import { fullPageTitle, softwareAutoTitle, TITLE_MAX } from "~/lib/public/titles";

const SITE = "FindBetterAlternatives";

describe("fullPageTitle", () => {
  it("adds the site name when the result fits in 60 characters", () => {
    expect(fullPageTitle("Privacy policy", SITE)).toBe("Privacy policy | FindBetterAlternatives");
  });
  it("uses the page title alone when adding the site name would pass 60 characters", () => {
    const t = "Best Microsoft Copilot alternatives (2026)";
    expect(fullPageTitle(t, SITE)).toBe(t);
  });
  it("keeps exactly 60 characters with the site name", () => {
    const t = "x".repeat(TITLE_MAX - ` | ${SITE}`.length);
    expect(fullPageTitle(t, SITE)).toHaveLength(TITLE_MAX);
  });
  it("returns the site name for the home page or an empty title", () => {
    expect(fullPageTitle(SITE, SITE)).toBe(SITE);
    expect(fullPageTitle("  ", SITE)).toBe(SITE);
  });
});

describe("softwareAutoTitle", () => {
  it("names the product and never says alternatives", () => {
    const t = softwareAutoTitle("Notion");
    expect(t).toBe("Notion: Features, Pricing Model and Platforms");
    expect(t.toLowerCase()).not.toContain("alternatives");
  });
  it("shortens the wording for long product names so it fits in 60 characters", () => {
    for (const name of [
      "JetBrains IntelliJ IDEA",
      "Microsoft Power Automate",
      "Akamai Cloud (Linode)",
      "Private Internet Access",
    ]) {
      const t = softwareAutoTitle(name);
      expect(t.length).toBeLessThanOrEqual(TITLE_MAX);
      expect(t.startsWith(`${name}: Features`)).toBe(true);
    }
  });
  it("falls back to the bare name when nothing else fits", () => {
    expect(softwareAutoTitle("y".repeat(55))).toBe("y".repeat(55));
  });
});
