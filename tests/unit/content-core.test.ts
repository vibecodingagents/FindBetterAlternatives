import { describe, expect, it } from "vitest";
import { availableActions, editPermissionFor, planTransition } from "~/lib/workflow";
import { normalizeDomain, normalizeName, safeHref, safeHttpUrl, slugify } from "~/lib/validation";
import { wwwRedirect } from "~/lib/site";
import { renderMarkdown, markdownToText } from "~/lib/markdown";
import { linkAttrs, opensInNewTab } from "~/lib/links";
import { parseBlocks } from "~/lib/blocks";

describe("workflow state machine", () => {
  it("follows draft → in_review → approved → published", () => {
    expect(planTransition("draft", "submit", "editor")).toEqual({ ok: true, to: "in_review" });
    expect(planTransition("in_review", "approve", "reviewer")).toEqual({ ok: true, to: "approved" });
    expect(planTransition("approved", "publish", "publisher")).toEqual({ ok: true, to: "published" });
  });
  it("never allows skipping review or publishing without the permission", () => {
    expect(planTransition("draft", "publish", "admin").ok).toBe(false);
    expect(planTransition("in_review", "publish", "admin").ok).toBe(false);
    expect(planTransition("approved", "publish", "reviewer").ok).toBe(false);
    expect(planTransition("in_review", "approve", "editor").ok).toBe(false);
  });
  it("unpublish hides but keeps approval; archived returns to draft", () => {
    expect(planTransition("published", "unpublish", "publisher")).toEqual({ ok: true, to: "approved" });
    expect(planTransition("archived", "unarchive", "admin")).toEqual({ ok: true, to: "draft" });
  });
  it("lists only permitted actions", () => {
    expect(availableActions("draft", "viewer")).toEqual([]);
    expect(availableActions("draft", "editor")).toEqual(["submit"]);
    expect(availableActions("published", "publisher")).toEqual(["unpublish", "flag", "archive"]);
  });
  it("editing live content needs publish rights", () => {
    expect(editPermissionFor("published")).toBe("content.publish");
    expect(editPermissionFor("needs_update")).toBe("content.publish");
    expect(editPermissionFor("draft")).toBe("content.edit");
  });
});

describe("normalisation", () => {
  it("slugifies names", () => {
    expect(slugify("Monday.com")).toBe("monday-com");
    expect(slugify("  Café & Co.  ")).toBe("cafe-and-co");
    expect(slugify("Notion+")).toBe("notion-plus");
  });
  it("accepts only safe http(s) URLs", () => {
    expect(safeHttpUrl("https://example.com/a")).toBe("https://example.com/a");
    for (const bad of [
      "javascript:alert(1)",
      "data:text/html,x",
      "//evil.com",
      "https://user:pw@x.com",
      "ftp://x.com",
      "https://localhost",
      "not a url",
    ])
      expect(safeHttpUrl(bad)).toBeNull();
    expect(safeHref("/guides/x/")).toBe("/guides/x/");
    expect(safeHref("//evil.com")).toBeNull();
  });
  it("normalises names and domains for duplicate detection", () => {
    expect(normalizeName("Notion App")).toBe("notion");
    expect(normalizeName("monday.com")).toBe("mondaycom");
    expect(normalizeDomain("https://www.Notion.so/product?x=1")).toBe("notion.so");
    expect(normalizeDomain("https://www.adobe.com/products/photoshop.html")).toBe("adobe.com/products/photoshop");
    expect(normalizeDomain("https://www.adobe.com/products/illustrator.html")).toBe("adobe.com/products/illustrator");
    expect(normalizeDomain("https://gemini.google.com")).toBe("gemini.google.com");
    expect(normalizeDomain("https://www.microsoft.com/en-us/microsoft-teams")).toBe("microsoft.com/microsoft-teams");
    expect(normalizeDomain("")).toBeNull();
  });
});

describe("restricted markdown", () => {
  it("escapes HTML and script", () => {
    const html = renderMarkdown('<script>alert(1)</script> <img src=x onerror="a()">');
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;");
  });
  it("drops unsafe link targets but keeps safe ones", () => {
    expect(renderMarkdown("[x](javascript:alert(1))")).not.toContain("href");
    expect(renderMarkdown('[x](https://a.example/?q="><b>)')).not.toContain("<b>");
    expect(renderMarkdown("[Guide](/guides/x/)")).toContain('<a href="/guides/x/">Guide</a>');
    expect(renderMarkdown("[Site](https://a.example)")).toContain('rel="noopener"');
  });
  it("opens links off the site in a new tab, with a screen-reader warning", () => {
    const ext = renderMarkdown("[Site](https://a.example)");
    expect(ext).toContain('target="_blank"');
    expect(ext).toContain("(opens in a new tab)");
    expect(renderMarkdown("[Visit](/go/jenkins/)")).toContain('target="_blank"');
    expect(renderMarkdown("[Guide](/guides/x/)")).not.toContain("target=");
    expect(renderMarkdown("[Home](https://findbetteralternatives.com/about/)")).not.toContain("target=");
  });
  it("renders lists, emphasis and paragraphs", () => {
    expect(renderMarkdown("- a\n- **b**")).toBe("<ul><li>a</li><li><strong>b</strong></li></ul>");
    expect(renderMarkdown("one\n\ntwo *x*")).toBe("<p>one</p>\n<p>two <em>x</em></p>");
    expect(markdownToText("**Hello** [world](/x/)")).toBe("Hello world");
  });
});

describe("content blocks", () => {
  it("accepts valid blocks and rejects unknown types or bad links", () => {
    expect(parseBlocks('[{"type":"heading","level":2,"text":"Hi"}]').ok).toBe(true);
    expect(parseBlocks('[{"type":"html","html":"<script>"}]').ok).toBe(false);
    const cta = parseBlocks('[{"type":"cta","label":"Go","href":"javascript:alert(1)"}]');
    expect(cta.ok).toBe(false);
  });
  it("checks table rows match the column count", () => {
    const r = parseBlocks(
      JSON.stringify([
        { type: "comparison_table", columns: ["Feature", "A", "B"], rows: [{ label: "Price", cells: ["x"] }] },
      ]),
    );
    expect(r).toEqual({ ok: false, error: expect.stringContaining("needs 2 cells") });
  });
  it("accepts an optional safe See more link on software cards", () => {
    const cards = (more_href?: string) =>
      parseBlocks(JSON.stringify([{ type: "software_cards", slugs: ["notion"], ...(more_href ? { more_href } : {}) }]));
    expect(cards().ok).toBe(true);
    expect(cards("/categories/ai-assistants/").ok).toBe(true);
    expect(cards("javascript:alert(1)").ok).toBe(false);
  });
  it("reports invalid JSON", () => {
    expect(parseBlocks("{oops")).toEqual({ ok: false, error: "Content blocks are not valid JSON." });
  });
});

describe("www redirect", () => {
  const site = "https://findbetteralternatives.com";
  it("sends www to the apex with the same path and query", () => {
    expect(wwwRedirect(new URL("https://www.findbetteralternatives.com/about/?x=1"), site)).toBe(
      "https://findbetteralternatives.com/about/?x=1",
    );
  });
  it("sends plain HTTP on the site's own hosts to HTTPS, admin pages included", () => {
    expect(wwwRedirect(new URL("http://findbetteralternatives.com/admin/login/?next=%2Fadmin%2F"), site)).toBe(
      "https://findbetteralternatives.com/admin/login/?next=%2Fadmin%2F",
    );
    expect(wwwRedirect(new URL("http://www.findbetteralternatives.com/software/notion/"), site)).toBe(
      "https://findbetteralternatives.com/software/notion/",
    );
  });
  it("leaves plain HTTP alone on other hosts and when the site itself is HTTP (local development)", () => {
    expect(wwwRedirect(new URL("http://localhost:4321/admin/login/"), "http://localhost:4321")).toBeNull();
    expect(wwwRedirect(new URL("http://example.com/"), site)).toBeNull();
  });
  it("leaves every other host alone", () => {
    expect(wwwRedirect(new URL("https://findbetteralternatives.com/"), site)).toBeNull();
    expect(wwwRedirect(new URL("https://findbetteralternatives.raghavendramarena.workers.dev/"), site)).toBeNull();
    expect(wwwRedirect(new URL("https://www.example.com/"), site)).toBeNull();
    expect(wwwRedirect(new URL("https://www.findbetteralternatives.com/"), undefined)).toBeNull();
  });
});

describe("new-tab links", () => {
  it("opens outbound redirects and other hosts in a new tab, keeps site links in place", () => {
    expect(opensInNewTab("/go/jenkins/?from=alternatives")).toBe(true);
    expect(opensInNewTab("/go/promo/3/")).toBe(true);
    expect(opensInNewTab("https://www.jenkins.io/")).toBe(true);
    expect(opensInNewTab("/alternatives/jenkins/")).toBe(false);
    expect(opensInNewTab("https://findbetteralternatives.com/x/")).toBe(false);
    expect(opensInNewTab("https://WWW.findbetteralternatives.com/x/")).toBe(false);
  });
  it("keeps rel extras such as sponsored", () => {
    expect(linkAttrs("/go/x/", "sponsored noopener noreferrer")).toEqual({
      target: "_blank",
      rel: "sponsored noopener noreferrer",
    });
    expect(linkAttrs("https://a.example")).toEqual({ target: "_blank", rel: "noopener" });
    expect(linkAttrs("/categories/x/")).toEqual({});
  });
});
