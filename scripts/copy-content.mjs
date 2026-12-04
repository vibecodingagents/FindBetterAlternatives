#!/usr/bin/env node
/**
 * One-time content copy between environments (used to start production from the reviewed staging content).
 *
 *   node scripts/copy-content.mjs --from staging --to production --remote [--dry-run] [--skip-media]
 *
 * Copies editorial content and its history: users, media (database rows and R2 files), categories, software,
 * alternatives, comparisons, pages, redirects, settings, monetization configuration, revisions and the audit log.
 * Never copies sign-in sessions, rate limits, visitor inquiries, click statistics or import logs. Rebuilds the
 * public search index for live software afterwards.
 *
 * Refuses to run unless the target database already has the schema (migrations applied) and holds no content, so it
 * can never overwrite or merge into a database that is in use. Use "--from default" for the top-level (local) config.
 * Uses `wrangler -c wrangler.jsonc` explicitly so a build's redirected config cannot change which database is used.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values: args } = parseArgs({
  options: {
    from: { type: "string" },
    to: { type: "string" },
    remote: { type: "boolean", default: false },
    "dry-run": { type: "boolean", default: false },
    "skip-media": { type: "boolean", default: false },
  },
});
if (!args.from || !args.to || args.from === args.to) {
  console.error("Usage: node scripts/copy-content.mjs --from <env> --to <env> [--remote] [--dry-run] [--skip-media]");
  process.exit(2);
}
const where = args.remote ? "--remote" : "--local";
const envArgs = (env) => (env === "default" ? [] : ["--env", env]);
const BUCKETS = { staging: "fba-media-staging", production: "fba-media-production", default: "fba-media-local" };

// Insert order respects foreign keys (deferred as well, for self-references such as parent categories).
const TABLES = [
  "users",
  "media",
  "categories",
  "software",
  "software_categories",
  "features",
  "software_features",
  "alternatives",
  "comparisons",
  "pages",
  "redirects",
  "site_settings",
  "ad_slots",
  "advertisers",
  "affiliate_links",
  "promotion_campaigns",
  "revisions",
  "audit_logs",
];
const PAGE = 500;

function wrangler(cmd) {
  return execFileSync("npx", ["wrangler", ...cmd, "-c", "wrangler.jsonc"], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}
function query(env, sql) {
  const out = wrangler(["d1", "execute", "DB", ...envArgs(env), where, "--json", "--command", sql]);
  const parsed = JSON.parse(out.slice(out.indexOf("[")));
  return parsed[0]?.results ?? [];
}
const sqlValue = (v) => {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "NULL";
  if (typeof v === "string") return `'${v.replaceAll("'", "''")}'`;
  throw new Error(`Unsupported value type: ${typeof v}`);
};
const ident = (name) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Unexpected identifier: ${name}`);
  return `"${name}"`;
};

// 1. Safety checks on the target.
const targetTables = new Set(query(args.to, "SELECT name FROM sqlite_master WHERE type = 'table'").map((r) => r.name));
for (const t of TABLES)
  if (!targetTables.has(t)) throw new Error(`Target has no table "${t}". Apply migrations first.`);
const [used] = query(
  args.to,
  "SELECT (SELECT COUNT(*) FROM users) + (SELECT COUNT(*) FROM software) + (SELECT COUNT(*) FROM pages) + (SELECT COUNT(*) FROM categories) AS n",
);
if (used.n > 0) {
  console.log(`Target "${args.to}" already has content (${used.n} rows); nothing copied.`);
  process.exit(0);
}

// 2. Build one SQL file with every row.
const lines = ["PRAGMA defer_foreign_keys = true;"];
const counts = {};
for (const t of TABLES) {
  const targetCols = new Set(query(args.to, `SELECT name FROM pragma_table_info('${t}')`).map((r) => r.name));
  let rows = 0;
  for (let offset = 0; ; offset += PAGE) {
    const batch = query(args.from, `SELECT * FROM ${ident(t)} ORDER BY rowid LIMIT ${PAGE} OFFSET ${offset}`);
    for (const row of batch) {
      const cols = Object.keys(row).filter((c) => targetCols.has(c));
      lines.push(
        `INSERT INTO ${ident(t)} (${cols.map(ident).join(", ")}) VALUES (${cols.map((c) => sqlValue(row[c])).join(", ")});`,
      );
    }
    rows += batch.length;
    if (batch.length < PAGE) break;
  }
  counts[t] = rows;
}
lines.push(
  "DELETE FROM software_fts;",
  "INSERT INTO software_fts (software_id, name, tagline, summary) SELECT id, name, coalesce(tagline, ''), coalesce(summary, '') FROM software WHERE status IN ('published', 'needs_update') AND deleted_at IS NULL;",
);
console.log("Rows to copy:", JSON.stringify(counts));

const media = query(args.from, "SELECT r2_key, mime FROM media WHERE deleted_at IS NULL ORDER BY id");
if (args["dry-run"]) {
  console.log(`Dry run: ${lines.length} SQL statements and ${media.length} media files would be copied.`);
  process.exit(0);
}

const dir = mkdtempSync(join(tmpdir(), "fba-copy-"));
try {
  // 3. Media files first, so no published page ever points at a missing logo.
  if (!args["skip-media"]) {
    const fromBucket = BUCKETS[args.from];
    const toBucket = BUCKETS[args.to];
    if (!fromBucket || !toBucket) throw new Error("Unknown bucket for this environment.");
    let n = 0;
    for (const m of media) {
      if (!/^[A-Za-z0-9/_.-]+$/.test(m.r2_key)) throw new Error(`Unexpected media key: ${m.r2_key}`);
      const file = join(dir, "object");
      wrangler(["r2", "object", "get", `${fromBucket}/${m.r2_key}`, where, "--file", file]);
      wrangler(["r2", "object", "put", `${toBucket}/${m.r2_key}`, where, "--file", file, "--content-type", m.mime]);
      n++;
    }
    console.log(`Copied ${n} media files from ${fromBucket} to ${toBucket}.`);
  }

  // 4. Database rows in one import.
  const sqlFile = join(dir, "content.sql");
  writeFileSync(sqlFile, lines.join("\n") + "\n");
  wrangler(["d1", "execute", "DB", ...envArgs(args.to), where, "--file", sqlFile, "--yes"]);

  // 5. Verify.
  const check = {};
  for (const t of TABLES) check[t] = query(args.to, `SELECT COUNT(*) AS n FROM ${ident(t)}`)[0].n;
  const mismatched = TABLES.filter((t) => check[t] !== counts[t]);
  if (mismatched.length) throw new Error(`Row counts differ after copy: ${mismatched.join(", ")}`);
  const [fts] = query(args.to, "SELECT COUNT(*) AS n FROM software_fts");
  console.log(`Copied all rows (counts match). Search index: ${fts.n} live products.`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
