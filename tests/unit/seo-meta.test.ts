import { describe, expect, it } from "vitest";
import {
  alternativesDescription,
  alternativesTitle,
  DESC_MAX,
  DESC_MIN,
  fullPageTitle,
  nameLead,
  platformPhrase,
  softwareAutoDescription,
  softwareAutoTitle,
  TITLE_MAX,
} from "~/lib/public/seo-meta";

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

describe("alternativesTitle", () => {
  it("contains the main phrase and fits in 60 characters", () => {
    expect(alternativesTitle("Notion", 2026)).toBe("Best Notion Alternatives & Competitors (2026)");
    const long = alternativesTitle("Microsoft Power Automate", 2026);
    expect(long).toBe("Best Microsoft Power Automate Alternatives (2026)");
    expect(long.length).toBeLessThanOrEqual(TITLE_MAX);
  });
});

describe("softwareAutoDescription", () => {
  const notion = {
    name: "Notion",
    tagline: "A connected workspace for notes, documents, wikis, databases and projects.",
    priceModel: "freemium",
    platforms: ["Web", "Windows", "macOS", "iOS", "Android"],
    alternatives: ["Coda", "Obsidian", "Evernote"],
  };
  it("leads with the product name and adds verified facts within 120–160 characters", () => {
    const d = softwareAutoDescription(notion);
    expect(d.startsWith("Notion is a connected workspace")).toBe(true);
    expect(d).toContain("Free plan available");
    expect(d.length).toBeGreaterThanOrEqual(DESC_MIN);
    expect(d.length).toBeLessThanOrEqual(DESC_MAX);
  });
  it("never states a price model it was not given", () => {
    const d = softwareAutoDescription({ ...notion, priceModel: "unknown", platforms: [] });
    expect(d).not.toMatch(/free|paid|subscription/i);
    expect(d.length).toBeLessThanOrEqual(DESC_MAX);
  });
  it("keeps a very long tagline within 160 characters", () => {
    const d = softwareAutoDescription({ ...notion, tagline: "A ".concat("very long tagline ".repeat(20)) });
    expect(d.length).toBeLessThanOrEqual(DESC_MAX);
  });
  it("uses Name: tagline when the tagline does not start with an article", () => {
    expect(nameLead("Notion", "Notion keeps notes and docs together.")).toBe("Notion keeps notes and docs together.");
    expect(nameLead("Grok", "Chat and search with real-time answers.")).toBe(
      "Grok: Chat and search with real-time answers.",
    );
  });
});

describe("platformPhrase", () => {
  it("reads naturally for the web and APIs", () => {
    expect(platformPhrase(["Web", "API"])).toBe("works on the web, via API");
    expect(platformPhrase(["self_hosted", "Self-hosted", "Web"].slice(1))).toBe("works on the web, can be self-hosted");
    expect(platformPhrase(["iOS", "Browser extension"])).toBe("works on iOS and a browser extension");
    expect(platformPhrase(["API"])).toBe("available via API");
    expect(platformPhrase(["Web", "Windows", "macOS"])).toBe("works on the web, Windows and macOS");
    expect(platformPhrase([])).toBe("");
  });
});

describe("alternativesDescription", () => {
  it("names the alternatives and stays within 160 characters", () => {
    const d = alternativesDescription("Notion", ["Coda", "Obsidian", "Evernote", "Craft"], 2026);
    expect(d.startsWith("The best Notion alternatives in 2026: Coda, Obsidian, Evernote and Craft.")).toBe(true);
    expect(d.length).toBeGreaterThanOrEqual(DESC_MIN);
    expect(d.length).toBeLessThanOrEqual(DESC_MAX);
  });
  it("lists fewer names when long names would overflow", () => {
    const d = alternativesDescription(
      "Microsoft Power Automate",
      ["Zapier", "Make", "Microsoft Dynamics 365 Business Central", "Workato"],
      2026,
    );
    expect(d.length).toBeLessThanOrEqual(DESC_MAX);
    expect(d).toContain("Microsoft Power Automate alternatives");
  });
});
