import { describe, expect, it } from "vitest";
import { categoryIcon, shortSummary, toolCount, wideColumnsClass } from "~/lib/public/category-directory";

describe("category directory helpers", () => {
  it("keeps the first sentence of a long description", () => {
    const d =
      "AI assistants answer questions, draft and edit text, summarise documents, help with code and, in some cases, create images, audio or voice. This category covers general chat assistants.";
    expect(shortSummary(d)).toBe(
      "AI assistants answer questions, draft and edit text, summarise documents, help with code and, in some cases, create images, audio or voice.",
    );
  });

  it("adds the second sentence only when the first is short and both fit", () => {
    expect(shortSummary("Password managers. They store and fill strong passwords for you.")).toBe(
      "Password managers. They store and fill strong passwords for you.",
    );
    expect(shortSummary("Short one. " + "x".repeat(200) + ".")).toBe("Short one.");
  });

  it("trims run-on text at a word boundary and handles empty input", () => {
    const out = shortSummary("word ".repeat(60), 100);
    expect(out.length).toBeLessThanOrEqual(100);
    expect(out.endsWith("…")).toBe(true);
    expect(out).not.toMatch(/wor…$/);
    expect(shortSummary(null)).toBe("");
  });

  it("never leaves a single card on the last row of the wide grid when another column count avoids it", () => {
    expect(wideColumnsClass(16)).toBe("lg:grid-cols-4");
    expect(wideColumnsClass(9)).toBe("lg:grid-cols-3"); // 4+4+1 would orphan; 3+3+3 doesn't
    expect(wideColumnsClass(13)).toBe("lg:grid-cols-4"); // both orphan; keep 4
    expect(wideColumnsClass(14)).toBe("lg:grid-cols-4");
  });

  it("picks an icon from the slug and name, with a neutral fallback", () => {
    expect(categoryIcon("ai-assistants", "AI assistants")).toBe("ai");
    expect(categoryIcon("email-marketing", "Email marketing")).toBe("email");
    expect(categoryIcon("developer-and-website-building", "Developer & website building")).toBe("code");
    expect(categoryIcon("website-builders", "Website builders")).toBe("website");
    expect(categoryIcon("productivity-and-collaboration", "Productivity & collaboration")).toBe("tasks");
    expect(categoryIcon("collaboration", "Collaboration")).toBe("chat");
    expect(categoryIcon("sales-and-crm", "Sales and CRM")).toBe("sales");
    expect(categoryIcon("gardening", "Gardening")).toBe("grid");
  });

  it("labels the tool count", () => {
    expect([toolCount(0), toolCount(1), toolCount(8)]).toEqual(["No tools yet", "1 tool", "8 tools"]);
  });
});
