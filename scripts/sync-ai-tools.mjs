#!/usr/bin/env node
/**
 * Adds the reviewed AI Tools content from one environment to another that is already in use (staging → production).
 *
 *   node scripts/sync-ai-tools.mjs --from staging --to production --remote [--apply]
 *
 * Without --apply it only prints the plan (a trial run). It copies:
 *   - the AI Tools root category and its subcategories (same IDs; never replaces a category that exists),
 *   - for a subcategory that is still a draft or in review at the target but published at the source: its
 *     description, SEO fields and published status (a category already published at the target is left alone),
 *   - software published at the source that the target does not have (matched by slug; target IDs are its own),
 *   - software that exists at the target only as a draft or in review: its content is replaced by the published
 *     source version and it is published,
 *   - category links of those products, plus links from already-published products to AI subcategories,
 *   - published alternatives that involve a product copied or updated above (when both ends are live),
 *   - logo / share images those records use (database rows and R2 files),
 * and writes a revision and an audit-log entry for every product and category it creates or changes, then refreshes
 * the search index for them. It never deletes anything and never changes a product, category, alternative or page
 * that is already published at the target. Every insert is skip-if-present, so running it again copies nothing twice.
 * Before writing it prints the database's Time Travel bookmark so the target can be restored to that moment.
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
    apply: { type: "boolean", default: false },
  },
});
if (!args.from || !args.to || args.from === args.to) {
  console.error("Usage: node scripts/sync-ai-tools.mjs --from <env> --to <env> [--remote] [--apply]");
  process.exit(2);
}
const where = args.remote ? "--remote" : "--local";
const envArgs = (env) => (env === "default" ? [] : ["--env", env]);
const BUCKETS = { staging: "fba-media-staging", production: "fba-media-production", default: "fba-media-local" };
const AI_ROOT = "ai-tools";
const NOW = new Date().toISOString();
const NOTE = `copied from ${args.from} (AI Tools content sync)`;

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
const q = (v) => {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "NULL";
  if (typeof v === "string") return `'${v.replaceAll("'", "''")}'`;
  throw new Error(`Unsupported value type: ${typeof v}`);
};
const ident = (name) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Unexpected identifier: ${name}`);
  return `"${name}"`;
};
const cols = (env, t) => query(env, `SELECT name FROM pragma_table_info('${t}')`).map((r) => r.name);
const swId = (slug) => `(SELECT id FROM software WHERE slug = ${q(slug)} AND deleted_at IS NULL)`;
const mediaRef = (key) => (key ? `(SELECT id FROM media WHERE r2_key = ${q(key)})` : "NULL");

// ---------- read both sides ----------
const [root] = query(
  args.from,
  `SELECT id FROM categories WHERE slug = '${AI_ROOT}' AND parent_id IS NULL AND deleted_at IS NULL`,
);
if (!root) throw new Error(`No "${AI_ROOT}" root category at ${args.from}.`);
const srcCats = query(
  args.from,
  `SELECT * FROM categories WHERE (id = ${root.id} OR parent_id = ${root.id}) AND deleted_at IS NULL ORDER BY parent_id IS NOT NULL, id`,
);
const aiCatIds = new Set(srcCats.map((c) => c.id));
const tgtCats = new Map(query(args.to, "SELECT id, slug, status, deleted_at FROM categories").map((c) => [c.id, c]));
const tgtCatSlugs = new Set(query(args.to, "SELECT slug FROM categories WHERE deleted_at IS NULL").map((c) => c.slug));
const newCats = [];
const catsToPublish = [];
for (const c of srcCats) {
  const t = tgtCats.get(c.id);
  if (t && t.slug !== c.slug)
    throw new Error(`Category id ${c.id} is "${t.slug}" at ${args.to} but "${c.slug}" at ${args.from}.`);
  if (t) {
    if (!t.deleted_at && c.status === "published" && (t.status === "draft" || t.status === "in_review"))
      catsToPublish.push(c);
    continue;
  }
  if (tgtCatSlugs.has(c.slug)) throw new Error(`Category slug "${c.slug}" already used at ${args.to} with another id.`);
  newCats.push(c);
}

const srcSw = query(args.from, "SELECT * FROM software WHERE status = 'published' AND deleted_at IS NULL ORDER BY id");
const srcById = new Map(srcSw.map((s) => [s.id, s]));
const tgtSw = new Map(
  query(args.to, "SELECT slug, status FROM software WHERE deleted_at IS NULL").map((s) => [s.slug, s.status]),
);
const tgtDeleted = new Set(query(args.to, "SELECT slug FROM software WHERE deleted_at IS NOT NULL").map((s) => s.slug));
const toInsert = [];
const toUpdate = [];
const skipped = [];
for (const s of srcSw) {
  const st = tgtSw.get(s.slug);
  if (st === undefined) {
    if (tgtDeleted.has(s.slug)) skipped.push(`${s.slug} (in the target's trash)`);
    else toInsert.push(s);
  } else if (st === "draft" || st === "in_review") toUpdate.push(s);
}
const changed = new Set([...toInsert, ...toUpdate].map((s) => s.slug));
// Live at the target once this runs: already published there, or copied/updated now.
const liveAfter = new Set([...[...tgtSw].filter(([, st]) => st === "published").map(([slug]) => slug), ...changed]);

// Category links: everything for changed products; AI subcategory links for products already live at the target.
const srcLinks = query(
  args.from,
  "SELECT software_id, category_id FROM software_categories ORDER BY software_id, category_id",
);
const links = [];
for (const l of srcLinks) {
  const s = srcById.get(l.software_id);
  if (!s || !liveAfter.has(s.slug)) continue;
  if (changed.has(s.slug) || aiCatIds.has(l.category_id)) links.push([s.slug, l.category_id]);
}

// Alternatives that involve a changed product, with both ends live at the target.
const srcAlts = query(
  args.from,
  `SELECT a.*, s.slug AS src_slug, c.slug AS cand_slug FROM alternatives a
     JOIN software s ON s.id = a.source_software_id JOIN software c ON c.id = a.candidate_software_id
    WHERE a.status = 'published' AND s.status = 'published' AND c.status = 'published'
      AND s.deleted_at IS NULL AND c.deleted_at IS NULL ORDER BY a.id`,
);
const alts = srcAlts.filter(
  (a) =>
    (changed.has(a.src_slug) || changed.has(a.cand_slug)) && liveAfter.has(a.src_slug) && liveAfter.has(a.cand_slug),
);

// Media used by the copied records.
const mediaIds = new Set();
for (const s of [...toInsert, ...toUpdate])
  for (const k of ["logo_media_id", "og_media_id"]) if (s[k]) mediaIds.add(s[k]);
for (const c of newCats) if (c.og_media_id) mediaIds.add(c.og_media_id);
const srcMedia = mediaIds.size
  ? query(args.from, `SELECT * FROM media WHERE id IN (${[...mediaIds].join(",")}) AND deleted_at IS NULL`)
  : [];
const mediaKey = new Map(srcMedia.map((m) => [m.id, m.r2_key]));
const tgtKeys = new Set(
  srcMedia.length
    ? query(args.to, `SELECT r2_key FROM media WHERE r2_key IN (${srcMedia.map((m) => q(m.r2_key)).join(",")})`).map(
        (m) => m.r2_key,
      )
    : [],
);
const newMedia = srcMedia.filter((m) => !tgtKeys.has(m.r2_key));
const tgtUsers = new Set(query(args.to, "SELECT id FROM users").map((u) => u.id));
const user = (v) => (v !== null && tgtUsers.has(v) ? v : null);

// ---------- plan ----------
console.log(`AI Tools sync ${args.from} → ${args.to} (${args.apply ? "APPLY" : "trial run, nothing written"})`);
console.log(
  `Categories to add (${newCats.length}): ${newCats.map((c) => `${c.slug}[${c.status}]`).join(", ") || "none"}`,
);
console.log(
  `Existing draft categories to publish (${catsToPublish.length}): ${catsToPublish.map((c) => c.slug).join(", ") || "none"}`,
);
console.log(`Products to add (${toInsert.length}): ${toInsert.map((s) => s.slug).join(", ") || "none"}`);
console.log(
  `Draft products to fill in and publish (${toUpdate.length}): ${toUpdate.map((s) => s.slug).join(", ") || "none"}`,
);
if (skipped.length) console.log(`Skipped (${skipped.length}): ${skipped.join(", ")}`);
console.log(`Category links to add (at most): ${links.length}`);
console.log(`Alternatives to add (at most): ${alts.length}`);
console.log(`Images to copy: ${newMedia.length} (${srcMedia.length - newMedia.length} already there)`);

// ---------- SQL ----------
const lines = ["PRAGMA defer_foreign_keys = true;"];
const mediaCols = cols(args.to, "media").filter((c) => c !== "id");
for (const m of newMedia) {
  const c = mediaCols.filter((k) => k in m);
  lines.push(
    `INSERT INTO media (${c.map(ident).join(", ")}) SELECT ${c.map((k) => (k === "uploader_id" ? q(user(m[k])) : q(m[k]))).join(", ")} WHERE NOT EXISTS (SELECT 1 FROM media WHERE r2_key = ${q(m.r2_key)});`,
  );
}
const catCols = cols(args.to, "categories");
const catVal = (c, k) =>
  k === "og_media_id"
    ? mediaRef(mediaKey.get(c[k]))
    : ["created_by", "updated_by"].includes(k)
      ? q(user(c[k]))
      : q(c[k]);
for (const c of newCats) {
  const ks = catCols.filter((k) => k in c);
  lines.push(
    `INSERT INTO categories (${ks.map(ident).join(", ")}) SELECT ${ks.map((k) => catVal(c, k)).join(", ")} WHERE NOT EXISTS (SELECT 1 FROM categories WHERE id = ${c.id}) AND NOT EXISTS (SELECT 1 FROM categories WHERE slug = ${q(c.slug)} AND deleted_at IS NULL);`,
  );
}
for (const c of catsToPublish)
  lines.push(
    `UPDATE categories SET description = ${q(c.description)}, seo_title = ${q(c.seo_title)}, seo_description = ${q(c.seo_description)}, status = 'published', published_at = ${q(c.published_at ?? NOW)}, version = version + 1, updated_by = ${q(user(1))}, updated_at = ${q(NOW)} WHERE id = ${c.id} AND slug = ${q(c.slug)} AND status IN ('draft', 'in_review') AND deleted_at IS NULL;`,
  );
const swCols = cols(args.to, "software");
const swVal = (s, k) =>
  k === "logo_media_id" || k === "og_media_id"
    ? mediaRef(mediaKey.get(s[k]))
    : k === "import_job_id"
      ? "NULL"
      : ["created_by", "updated_by", "reviewed_by"].includes(k)
        ? q(user(s[k]))
        : q(s[k]);
for (const s of toInsert) {
  const ks = swCols.filter((k) => k !== "id" && k in s);
  lines.push(
    `INSERT INTO software (${ks.map(ident).join(", ")}) SELECT ${ks.map((k) => swVal(s, k)).join(", ")} WHERE NOT EXISTS (SELECT 1 FROM software WHERE slug = ${q(s.slug)} AND deleted_at IS NULL);`,
  );
}
const keep = new Set(["id", "slug", "created_at", "created_by", "import_job_id", "version", "deleted_at"]);
for (const s of toUpdate) {
  const ks = swCols.filter((k) => !keep.has(k) && k in s);
  lines.push(
    `UPDATE software SET ${ks
      .map((k) =>
        // Keep an image the target already has when the source record has none.
        k === "logo_media_id" || k === "og_media_id"
          ? `${ident(k)} = coalesce(${swVal(s, k)}, ${ident(k)})`
          : `${ident(k)} = ${swVal(s, k)}`,
      )
      .join(
        ", ",
      )}, version = version + 1 WHERE slug = ${q(s.slug)} AND deleted_at IS NULL AND status IN ('draft', 'in_review');`,
  );
}
for (const [slug, cat] of links)
  lines.push(
    `INSERT OR IGNORE INTO software_categories (software_id, category_id) SELECT ${swId(slug)}, ${cat} WHERE ${swId(slug)} IS NOT NULL AND EXISTS (SELECT 1 FROM categories WHERE id = ${cat});`,
  );
const altCols = [
  "editorial_rank",
  "best_for",
  "rationale",
  "tradeoffs",
  "status",
  "reviewed_by",
  "reviewed_at",
  "version",
  "created_at",
  "updated_at",
];
for (const a of alts)
  lines.push(
    `INSERT INTO alternatives (source_software_id, candidate_software_id, ${altCols.join(", ")}) SELECT s.id, c.id, ${altCols.map((k) => (k === "reviewed_by" ? q(user(a[k])) : q(a[k]))).join(", ")} FROM software s, software c WHERE s.slug = ${q(a.src_slug)} AND s.deleted_at IS NULL AND c.slug = ${q(a.cand_slug)} AND c.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM alternatives x WHERE x.source_software_id = s.id AND x.candidate_software_id = c.id);`,
  );
// History, audit log and search index for the records created or changed.
const changedList = [...changed].map(q).join(", ") || "NULL";
const swSnap = `json_object(${swCols.map((k) => `'${k}', software.${ident(k)}`).join(", ")}, 'category_ids', json((SELECT json_group_array(category_id) FROM software_categories WHERE software_id = software.id)))`;
const catSnap = `json_object(${catCols.map((k) => `'${k}', categories.${ident(k)}`).join(", ")})`;
const newCatList = newCats.map((c) => c.id).join(", ") || "NULL";
const pubCatList = catsToPublish.map((c) => c.id).join(", ") || "NULL";
lines.push(
  `INSERT INTO revisions (entity_type, entity_id, version, snapshot, actor_id, created_at) SELECT 'category', id, version, ${catSnap}, ${q(user(1))}, ${q(NOW)} FROM categories WHERE id IN (${newCatList}, ${pubCatList});`,
  `INSERT INTO revisions (entity_type, entity_id, version, snapshot, actor_id, created_at) SELECT 'software', id, version, ${swSnap}, ${q(user(1))}, ${q(NOW)} FROM software WHERE slug IN (${changedList}) AND deleted_at IS NULL;`,
  `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, summary, ip_hash, created_at) SELECT ${q(user(1))}, 'category.create', 'category', id, ${q(NOTE)}, NULL, ${q(NOW)} FROM categories WHERE id IN (${newCatList});`,
  `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, summary, ip_hash, created_at) SELECT ${q(user(1))}, 'category.publish', 'category', id, ${q(NOTE)}, NULL, ${q(NOW)} FROM categories WHERE id IN (${pubCatList});`,
  `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, summary, ip_hash, created_at) SELECT ${q(user(1))}, CASE WHEN slug IN (${toUpdate.map((s) => q(s.slug)).join(", ") || "NULL"}) THEN 'software.update' ELSE 'software.create' END, 'software', id, ${q(NOTE)}, NULL, ${q(NOW)} FROM software WHERE slug IN (${changedList}) AND deleted_at IS NULL;`,
  `DELETE FROM software_fts WHERE software_id IN (SELECT id FROM software WHERE slug IN (${changedList}) AND deleted_at IS NULL);`,
  `INSERT INTO software_fts (software_id, name, tagline, summary) SELECT id, name, coalesce(tagline, ''), coalesce(summary, '') FROM software WHERE slug IN (${changedList}) AND status IN ('published', 'needs_update') AND deleted_at IS NULL;`,
);
console.log(`SQL statements: ${lines.length}`);

if (!args.apply) {
  console.log("Trial run only. Re-run with --apply to copy.");
  process.exit(0);
}

// ---------- apply ----------
if (args.remote) {
  // Time Travel exists only for remote databases; a failure here stops the run before anything is written.
  const tt = wrangler(["d1", "time-travel", "info", "DB", ...envArgs(args.to)]);
  console.log(`Restore point before writing (D1 Time Travel):\n${tt.trim()}`);
}
const before = query(
  args.to,
  "SELECT (SELECT COUNT(*) FROM software WHERE status = 'published' AND deleted_at IS NULL) sw, (SELECT COUNT(*) FROM categories WHERE deleted_at IS NULL) cats, (SELECT COUNT(*) FROM alternatives) alts",
)[0];
const dir = mkdtempSync(join(tmpdir(), "fba-ai-sync-"));
try {
  const fromBucket = BUCKETS[args.from];
  const toBucket = BUCKETS[args.to];
  if (!fromBucket || !toBucket) throw new Error("Unknown bucket for this environment.");
  for (const m of newMedia) {
    if (!/^[A-Za-z0-9/_.-]+$/.test(m.r2_key)) throw new Error(`Unexpected media key: ${m.r2_key}`);
    const file = join(dir, "object");
    wrangler(["r2", "object", "get", `${fromBucket}/${m.r2_key}`, where, "--file", file]);
    wrangler(["r2", "object", "put", `${toBucket}/${m.r2_key}`, where, "--file", file, "--content-type", m.mime]);
  }
  console.log(`Copied ${newMedia.length} image files.`);
  const sqlFile = join(dir, "sync.sql");
  writeFileSync(sqlFile, lines.join("\n") + "\n");
  wrangler(["d1", "execute", "DB", ...envArgs(args.to), where, "--file", sqlFile, "--yes"]);

  // ---------- verify ----------
  const after = query(
    args.to,
    "SELECT (SELECT COUNT(*) FROM software WHERE status = 'published' AND deleted_at IS NULL) sw, (SELECT COUNT(*) FROM categories WHERE deleted_at IS NULL) cats, (SELECT COUNT(*) FROM alternatives) alts",
  )[0];
  console.log(`Before: ${JSON.stringify(before)}  After: ${JSON.stringify(after)}`);
  const missing = [...changed].filter(
    (slug) =>
      !query(args.to, `SELECT 1 FROM software WHERE slug = ${q(slug)} AND status = 'published' AND deleted_at IS NULL`)
        .length,
  );
  if (missing.length) throw new Error(`Not published at ${args.to} after the copy: ${missing.join(", ")}`);
  const catsMissing = srcCats.filter(
    (c) => !query(args.to, `SELECT 1 FROM categories WHERE id = ${c.id} AND slug = ${q(c.slug)}`).length,
  );
  if (catsMissing.length)
    throw new Error(`Categories missing after the copy: ${catsMissing.map((c) => c.slug).join(", ")}`);
  const hidden = query(
    args.to,
    `SELECT c.slug FROM categories c WHERE c.parent_id = ${root.id} AND c.status = 'published' AND c.deleted_at IS NULL
       AND EXISTS (SELECT 1 FROM software_categories x JOIN software s ON s.id = x.software_id WHERE x.category_id = c.id AND s.deleted_at IS NULL AND s.status NOT IN ('published', 'needs_update'))`,
  );
  if (hidden.length)
    console.log(
      `Note: published AI categories hidden by an unpublished listed product: ${hidden.map((h) => h.slug).join(", ")}`,
    );
  console.log(
    `Done: ${changed.size} products published, ${newCats.length} categories added, ${catsToPublish.length} categories published, ${after.alts - before.alts} alternatives added.`,
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
