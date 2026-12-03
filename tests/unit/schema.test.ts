import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

/** Applies every migration to an in-memory SQLite DB to catch syntax/constraint errors before D1 sees them. */
describe("D1 migrations", () => {
  const db = new DatabaseSync(":memory:");
  for (const file of readdirSync("migrations").sort()) db.exec(readFileSync(`migrations/${file}`, "utf8"));
  const now = "2026-12-03T00:00:00.000Z";

  it("creates the core editorial and governance tables", () => {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[];
    const names = new Set(tables.map((t) => t.name));
    for (const t of [
      "users",
      "sessions",
      "software",
      "categories",
      "pages",
      "revisions",
      "audit_logs",
      "import_jobs",
      "import_rows",
      "promotion_campaigns",
    ])
      expect(names.has(t)).toBe(true);
  });

  it("enforces unique slugs among non-deleted software but allows reuse after soft delete", () => {
    const ins = db.prepare(
      "INSERT INTO software (slug, name, name_normalized, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?)",
    );
    ins.run("notion", "Notion", "notion", now, now, now);
    ins.run("notion", "Notion", "notion", now, now, null);
    expect(() => ins.run("notion", "Notion 2", "notion2", now, now, null)).toThrow(/UNIQUE/);
  });

  it("rejects promotions whose end is not after their start", () => {
    db.prepare("INSERT INTO advertisers (id, name, created_at, updated_at) VALUES (1, 'A', ?, ?)").run(now, now);
    expect(() =>
      db
        .prepare(
          "INSERT INTO promotion_campaigns (advertiser_id, placement, headline, destination_url, start_at, end_at, created_at, updated_at) VALUES (1, 'banner', 'x', 'https://a.example', ?, ?, ?, ?)",
        )
        .run(now, now, now, now),
    ).toThrow(/CHECK/);
  });

  it("allows only one active affiliate link per software", () => {
    const ins = db.prepare(
      "INSERT INTO affiliate_links (software_id, partner, approved_url, active, created_at, updated_at) VALUES (1, 'p', 'https://a.example', 1, ?, ?)",
    );
    ins.run(now, now);
    expect(() => ins.run(now, now)).toThrow(/UNIQUE/);
  });
});
