import { describe, expect, it } from "vitest";
import { WORKBOOK } from "~/lib/ai-tools/import";
import { aiCategoryIcon, aiChipLabel } from "~/lib/ai-tools/icons";
import { AI_RESERVED_SLUGS, categoryPath, isAiRoot, isAiSubcategory, withAiToolsLink } from "~/lib/ai-tools/paths";
import { normalizeDomain, RESERVED_ROOT_SLUGS } from "~/lib/validation";
import { aiCategoryDescription, aiCategoryTitle, aiIndexDescription, aiIndexTitle } from "~/lib/public/seo-meta";

// The site's ordinary categories (production, 2026-12-08); AI subcategory slugs must not reuse them.
const EXISTING_CATEGORY_SLUGS = [
  "ai-assistants",
  "automation",
  "cloud-storage",
  "communication-and-meetings",
  "customer-support",
  "databases-and-backend",
  "design-and-creative",
  "developer-tools",
  "docs-notes-and-whiteboards",
  "email-marketing",
  "hosting-and-deployment",
  "marketing-and-business",
  "project-and-task-management",
  "sales-and-crm",
  "security",
  "website-builders-and-cms",
];

describe("AI Tools workbook data", () => {
  it("has the 64 categories in workbook order with unique, valid slugs", () => {
    expect(WORKBOOK.categories).toHaveLength(64);
    expect(WORKBOOK.categories.map((c) => c.no)).toEqual(Array.from({ length: 64 }, (_, i) => i + 1));
    const slugs = WORKBOOK.categories.map((c) => c.slug);
    expect(new Set(slugs).size).toBe(64);
    for (const s of slugs) {
      expect(s).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(AI_RESERVED_SLUGS.has(s)).toBe(false);
      expect(s).not.toBe("ai-tools");
    }
    expect(RESERVED_ROOT_SLUGS.has("ai-tools")).toBe(true);
    for (const s of EXISTING_CATEGORY_SLUGS) expect(slugs).not.toContain(s);
    expect(slugs).toContain("ai-email-marketing");
    expect(slugs).toContain("ai-customer-support");
  });

  it("has 192 listings of 189 unique tools: 53 existing and 136 new", () => {
    const listings = WORKBOOK.categories.reduce((n, c) => n + c.tools.length, 0);
    expect(listings).toBe(192);
    expect(WORKBOOK.tools).toHaveLength(189);
    expect(WORKBOOK.tools.filter((t) => t.existing)).toHaveLength(53);
    expect(WORKBOOK.tools.filter((t) => !t.existing)).toHaveLength(136);
    expect(new Set(WORKBOOK.tools.map((t) => t.slug)).size).toBe(189);
    expect(WORKBOOK.tools.reduce((n, t) => n + t.categories.length, 0)).toBe(192);
  });

  it("links tools and categories both ways, with Synthesia, Motion and ClickUp in two categories", () => {
    for (const t of WORKBOOK.tools)
      for (const no of t.categories) expect(WORKBOOK.categories[no - 1]?.tools).toContain(t.slug);
    const multi = WORKBOOK.tools
      .filter((t) => t.categories.length > 1)
      .map((t) => t.name)
      .sort();
    expect(multi).toEqual(["ClickUp", "Motion", "Synthesia"]);
  });

  it("gives every new tool an http(s) URL, and no two new tools share a domain unless it is a multi-product host", () => {
    const seen = new Map<string, string>();
    for (const t of WORKBOOK.tools.filter((x) => !x.existing)) {
      expect(t.url).toMatch(/^https?:\/\//);
      const d = normalizeDomain(t.url);
      expect(d).toBeTruthy();
      if (d && seen.has(d) && d !== "autodesk.com") throw new Error(`${t.name} and ${seen.get(d)} share ${d}`);
      if (d) seen.set(d, t.name);
    }
  });
});

describe("AI Tools URLs and menu", () => {
  it("builds category paths", () => {
    expect(categoryPath({ slug: "ai-tools", parent_slug: null })).toBe("/ai-tools/");
    expect(categoryPath({ slug: "voice-agents-receptionists", parent_slug: "ai-tools" })).toBe(
      "/ai-tools/voice-agents-receptionists/",
    );
    expect(categoryPath({ slug: "project-management", parent_slug: null })).toBe("/categories/project-management/");
    expect(isAiRoot({ slug: "ai-tools", parent_slug: null })).toBe(true);
    expect(isAiSubcategory({ slug: "x", parent_slug: "ai-tools" })).toBe(true);
    expect(isAiSubcategory({ slug: "x", parent_slug: null })).toBe(false);
  });

  it("adds AI Tools after Categories only while the directory is public", () => {
    const nav = [
      { label: "Home", href: "/" },
      { label: "Categories", href: "/categories/" },
      { label: "Blog", href: "/blog/" },
    ];
    expect(withAiToolsLink(nav, true).map((l) => l.href)).toEqual(["/", "/categories/", "/ai-tools/", "/blog/"]);
    expect(withAiToolsLink(nav, false)).toEqual(nav);
    const custom = [...nav, { label: "AI", href: "/ai-tools/" }];
    expect(withAiToolsLink(custom, true)).toEqual(custom);
    expect(withAiToolsLink(custom, false)).toEqual(nav);
  });

  it("writes AI page titles and descriptions within limits", () => {
    const t = aiCategoryTitle("AI Voice Agents", ["Synthflow", "Retell AI", "Bland AI"]);
    expect(t.length).toBeLessThanOrEqual(60);
    expect(t.startsWith("AI Voice Agents")).toBe(true);
    const d = aiCategoryDescription("AI Voice Agents", ["Synthflow", "Retell AI", "Bland AI"]);
    expect(d.length).toBeLessThanOrEqual(160);
    expect(aiIndexTitle(64)).toBe("AI Tools Directory: 64 Categories");
    expect(aiIndexDescription(WORKBOOK.categories.map((c) => c.name)).length).toBeLessThanOrEqual(160);
  });
});

describe("AI category chips", () => {
  it("gives every workbook category its own mapped icon and a short label", () => {
    for (const c of WORKBOOK.categories) {
      expect(aiCategoryIcon(c.slug)).toBeTruthy();
      expect(aiChipLabel(c.name)).not.toMatch(/^AI /);
    }
    const mapped = WORKBOOK.categories.filter(
      (c) => c.slug !== "chatbots-assistants" && aiCategoryIcon(c.slug) === "ai",
    );
    expect(mapped).toEqual([]);
    expect(aiChipLabel("AI Voice Agents & Receptionists")).toBe("Voice Agents & Receptionists");
  });
});
