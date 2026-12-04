import { describe, expect, it } from "vitest";
import {
  categoryIcon,
  columnsClass,
  evenColumns,
  majorityCategory,
  shortSummary,
  toolCount,
  wideColumnsClass,
} from "~/lib/public/category-directory";

describe("category directory helpers", () => {
  it("ends a long first sentence at a natural break, never mid-phrase", () => {
    expect(
      shortSummary(
        "AI assistants answer questions, draft and edit text, summarise documents, help with code and, in some cases, create images, audio or voice. This category covers general chat assistants.",
      ),
    ).toBe("AI assistants answer questions, draft and edit text, summarise documents, help with code…");
    expect(
      shortSummary(
        "Platforms and tools developers use to write, host, test and ship software: code hosting and CI/CD, code editors and AI coding tools.",
      ),
    ).toBe("Platforms and tools developers use to write, host, test and ship software.");
    expect(
      shortSummary(
        "Services for storing, syncing and sharing files across devices and with other people. Some focus on families.",
      ),
    ).toBe("Services for storing, syncing and sharing files across devices and with other people.");
  });

  it("adds the second sentence only when the first is short and both fit", () => {
    expect(shortSummary("Password managers. They store and fill strong passwords for you.")).toBe(
      "Password managers. They store and fill strong passwords for you.",
    );
    expect(shortSummary("Short one. " + "x".repeat(200) + ".")).toBe("Short one.");
  });

  it("trims run-on text at a word boundary and handles empty input", () => {
    const out = shortSummary("word ".repeat(60), 100);
    expect(out.length).toBeLessThanOrEqual(101);
    expect(out.endsWith("…")).toBe(true);
    expect(out).not.toMatch(/wor…$/);
    expect(shortSummary(null)).toBe("");
    // Several joining words in a row are all dropped ("devices and with…" → "devices…").
    expect(
      shortSummary(
        "Services for storing, syncing and sharing files across devices and with other people. Some focus on families.",
        75,
      ),
    ).toBe("Services for storing, syncing and sharing files across devices…");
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
    expect(categoryIcon("docs-notes-and-whiteboards", "Docs, notes & whiteboards")).toBe("publishing");
    expect(categoryIcon("project-and-task-management", "Project & task management")).toBe("tasks");
    expect(categoryIcon("communication-and-meetings", "Communication & meetings")).toBe("chat");
    expect(categoryIcon("website-builders-and-cms", "Website builders & CMS")).toBe("website");
    expect(categoryIcon("gardening", "Gardening")).toBe("grid");
  });

  it("labels the tool count", () => {
    expect([toolCount(0), toolCount(1), toolCount(8)]).toEqual(["No tools yet", "1 tool", "8 tools"]);
  });

  it("picks a card column count that leaves no single card on the last row", () => {
    expect(evenColumns(10, [3, 4])).toBe(4); // 3+3+3+1 would orphan; 4+4+2 doesn't
    expect(evenColumns(9, [3, 4])).toBe(3);
    expect(evenColumns(2, [3, 4])).toBe(3); // fewer cards than columns is fine
    expect(evenColumns(13, [3, 4])).toBe(3); // both orphan: keep the first choice
    expect(evenColumns(10, [3, 2])).toBe(2);
    expect(columnsClass("lg", 4)).toBe("lg:grid-cols-4");
    expect(columnsClass("xl", 2)).toBe("xl:grid-cols-2");
    expect(columnsClass("md", evenColumns(5, [2, 3]))).toBe("md:grid-cols-3");
  });
});

describe("majorityCategory", () => {
  it("picks the category most products are in", () => {
    expect(majorityCategory(["a", "b", "b", "c", "b", "a"])).toBe("b");
  });
  it("breaks a tie in favour of the first category seen", () => {
    expect(majorityCategory(["x", "y", "y", "x"])).toBe("x");
  });
  it("ignores products without a published category", () => {
    expect(majorityCategory([null, undefined, "a", null])).toBe("a");
  });
  it("returns null when there is nothing to link to", () => {
    expect(majorityCategory([])).toBeNull();
    expect(majorityCategory([null, null])).toBeNull();
  });
});
