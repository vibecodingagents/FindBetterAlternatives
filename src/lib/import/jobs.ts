import { assertCan } from "../auth/permissions";
import { auditStatement } from "../audit";
import { NotFoundError, ValidationError, WorkflowError } from "../errors";
import { nowIso } from "../time";
import { slugify } from "../validation";
import { createRecord, createStatements, GUARD, GUARD_CLEAN, runBatch, type Actor } from "../content/store";
import { CsvError, decodeUtf8, parseCsv, toCsv } from "./csv";
import {
  checkHeader,
  COLUMNS,
  MAX_ROWS,
  normalizeRow,
  SCHEMA_VERSION,
  templateCsvHeader,
  type NormalizedRow,
  type RowMessage,
} from "./schema";

/**
 * Bulk CSV import (ADR-005): upload → dry-run classification → approval → resumable batched commit.
 * Imports only ever create drafts. Existing records are never modified; any difference is reported as a conflict.
 */
export type Classification = "new" | "duplicate" | "conflict" | "invalid";
export type JobStatus = "previewed" | "approved" | "committing" | "completed" | "failed" | "cancelled";
export const COMMIT_BATCH_SIZE = 50;

export interface ImportMessage extends RowMessage {
  current?: string | null;
  incoming?: string | null;
}

export interface ImportJob {
  id: number;
  filename: string;
  file_sha256: string;
  schema_version: string;
  status: JobStatus;
  total_rows: number;
  new_rows: number;
  duplicate_rows: number;
  conflict_rows: number;
  invalid_rows: number;
  committed_rows: number;
  created_by: number | null;
  created_by_name?: string | null;
  approved_by: number | null;
  warnings: string;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface ImportRow {
  id: number;
  job_id: number;
  line_number: number;
  raw: string;
  normalized: string | null;
  classification: Classification;
  messages: string;
  match_software_id: number | null;
  committed: number;
  result_software_id: number | null;
}

interface ExistingSoftware {
  id: number;
  slug: string;
  name: string;
  name_normalized: string;
  domain_normalized: string | null;
  official_url: string | null;
  tagline: string | null;
  summary: string | null;
  price_model: string;
  license: string | null;
  platforms: string;
  status: string;
  deleted_at: string | null;
}

const PARAM_CHUNK = 90;

/** Looks up existing software by any dedup key, chunking IN lists to stay under D1's bound-parameter limit. */
async function findExisting(
  db: D1Database,
  keys: { slugs: string[]; domains: string[]; names: string[] },
): Promise<ExistingSoftware[]> {
  const byId = new Map<number, ExistingSoftware>();
  const cols = `id, slug, name, name_normalized, domain_normalized, official_url, tagline, summary, price_model, license,
    platforms, status, deleted_at`;
  for (const [col, values] of [
    ["slug", keys.slugs],
    ["domain_normalized", keys.domains],
    ["name_normalized", keys.names],
  ] as const) {
    const uniq = [...new Set(values.filter(Boolean))];
    for (let i = 0; i < uniq.length; i += PARAM_CHUNK) {
      const chunk = uniq.slice(i, i + PARAM_CHUNK);
      const rows = (
        await db
          .prepare(`SELECT ${cols} FROM software WHERE ${col} IN (${chunk.map(() => "?").join(",")})`)
          .bind(...chunk)
          .all<ExistingSoftware>()
      ).results;
      for (const r of rows) byId.set(r.id, r);
    }
  }
  return [...byId.values()];
}

/** Field-level differences between an incoming row and an existing record (only fields the CSV provides). */
function diff(row: NormalizedRow, rec: ExistingSoftware): ImportMessage[] {
  const out: ImportMessage[] = [];
  const cmp = (field: string, current: string | null, incoming: string | null) => {
    if (incoming === null || incoming === "") return;
    if ((current ?? "") !== incoming)
      out.push({ field, level: "error", message: `Differs from existing record #${rec.id}.`, current, incoming });
  };
  cmp("name", rec.name, row.name);
  cmp("slug", rec.slug, row.slug);
  if (row.official_url && rec.domain_normalized !== row.domain_normalized)
    cmp("official_url", rec.official_url, row.official_url);
  cmp("tagline", rec.tagline, row.tagline);
  cmp("summary", rec.summary, row.summary);
  if (row.price_model !== "unknown") cmp("price_model", rec.price_model, row.price_model);
  cmp("license", rec.license, row.license);
  if (row.platforms.length) {
    const cur = (JSON.parse(rec.platforms || "[]") as string[]).slice().sort().join("|");
    cmp("platforms", cur, row.platforms.slice().sort().join("|"));
  }
  return out;
}

interface Classified {
  classification: Classification;
  messages: ImportMessage[];
  matchId: number | null;
}

/** Classifies a valid row against existing records. Exact repeats are duplicates; anything else is a conflict. */
function classifyAgainst(row: NormalizedRow, existing: ExistingSoftware[]): Classified {
  const hits = existing.filter(
    (r) =>
      r.slug === row.slug ||
      (row.domain_normalized !== null && r.domain_normalized === row.domain_normalized) ||
      r.name_normalized === row.name_normalized,
  );
  if (hits.length === 0) return { classification: "new", messages: [], matchId: null };
  if (hits.length > 1)
    return {
      classification: "conflict",
      matchId: hits[0]?.id ?? null,
      messages: [
        {
          field: "_row",
          level: "error",
          message: `Matches several existing records (${hits.map((h) => `#${h.id} ${h.name}`).join(", ")}). Resolve manually; imports never merge.`,
        },
      ],
    };
  const rec = hits[0] as ExistingSoftware;
  if (rec.deleted_at)
    return {
      classification: "conflict",
      matchId: rec.id,
      messages: [
        { field: "_row", level: "error", message: `Matches record #${rec.id} in the trash. Restore it instead.` },
      ],
    };
  const d = diff(row, rec);
  if (d.length === 0)
    return {
      classification: "duplicate",
      matchId: rec.id,
      messages: [
        { field: "_row", level: "warning", message: `Already exists as #${rec.id} (${rec.status}); skipped.` },
      ],
    };
  return { classification: "conflict", matchId: rec.id, messages: d };
}

export interface CreateJobResult {
  jobId: number;
}

/** Parses, validates and classifies an uploaded CSV, storing a dry-run preview. Nothing is created yet. */
export async function createImportJob(
  db: D1Database,
  file: { name: string; bytes: Uint8Array },
  actor: Actor,
): Promise<CreateJobResult> {
  assertCan(actor.role, "content.edit");
  let records;
  let header;
  try {
    records = parseCsv(decodeUtf8(file.bytes));
    if (records.length === 0) throw new CsvError("The file is empty.");
    header = checkHeader((records[0] as { cells: string[] }).cells);
  } catch (e) {
    throw new ValidationError({ file: e instanceof Error ? e.message : String(e) });
  }
  const headerLength = (records[0] as { cells: string[] }).cells.length;
  const data = records.slice(1);
  if (data.length === 0) throw new ValidationError({ file: "The file has a header but no data rows." });
  if (data.length > MAX_ROWS)
    throw new ValidationError({ file: `The file has ${data.length} rows; the limit is ${MAX_ROWS} per import.` });

  const parsed = data.map((r) => ({ line: r.line, ...normalizeRow(r.cells, header, headerLength) }));
  const valid = parsed.filter((p) => p.row !== null);
  const existing = await findExisting(db, {
    slugs: valid.map((p) => p.row?.slug ?? ""),
    domains: valid.map((p) => p.row?.domain_normalized ?? ""),
    names: valid.map((p) => p.row?.name_normalized ?? ""),
  });

  // Earlier valid lines in this file, by each dedup key.
  const seen = { slug: new Map<string, number>(), domain: new Map<string, number>(), name: new Map<string, number>() };
  const rowsByLine = new Map<number, NormalizedRow>();
  const out = parsed.map((p) => {
    const messages: ImportMessage[] = [...p.messages];
    if (!p.row) return { ...p, classification: "invalid" as Classification, messages, matchId: null };
    const row = p.row;
    const prior =
      seen.slug.get(row.slug) ??
      (row.domain_normalized ? seen.domain.get(row.domain_normalized) : undefined) ??
      seen.name.get(row.name_normalized);
    if (prior !== undefined) {
      const first = rowsByLine.get(prior);
      const exact =
        first?.slug === row.slug &&
        first.domain_normalized === row.domain_normalized &&
        first.name_normalized === row.name_normalized;
      messages.push({
        field: "_row",
        level: exact ? "warning" : "error",
        message: exact
          ? `Repeats line ${prior} of this file; skipped.`
          : `Collides with line ${prior} of this file (same slug, website or name). Resolve manually.`,
      });
      return { ...p, classification: (exact ? "duplicate" : "conflict") as Classification, messages, matchId: null };
    }
    seen.slug.set(row.slug, p.line);
    if (row.domain_normalized) seen.domain.set(row.domain_normalized, p.line);
    seen.name.set(row.name_normalized, p.line);
    rowsByLine.set(p.line, row);
    const c = classifyAgainst(row, existing);
    return { ...p, classification: c.classification, messages: [...messages, ...c.messages], matchId: c.matchId };
  });

  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", file.bytes.slice()));
  const sha = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
  const warnings = [...header.warnings];
  const previous = await db
    .prepare("SELECT id FROM import_jobs WHERE file_sha256 = ? ORDER BY id DESC LIMIT 1")
    .bind(sha)
    .first<{ id: number }>();
  if (previous) warnings.push(`This exact file was uploaded before (import #${previous.id}).`);

  const count = (c: Classification) => out.filter((r) => r.classification === c).length;
  const now = nowIso();
  const job = await db
    .prepare(
      `INSERT INTO import_jobs (filename, file_sha256, schema_version, status, total_rows, new_rows, duplicate_rows,
         conflict_rows, invalid_rows, committed_rows, created_by, warnings, created_at, updated_at)
       VALUES (?, ?, ?, 'previewed', ?, ?, ?, ?, ?, 0, ?, ?, ?, ?) RETURNING id`,
    )
    .bind(
      file.name.slice(0, 200) || "upload.csv",
      sha,
      SCHEMA_VERSION,
      out.length,
      count("new"),
      count("duplicate"),
      count("conflict"),
      count("invalid"),
      actor.id,
      JSON.stringify(warnings),
      now,
      now,
    )
    .first<{ id: number }>();
  if (!job) throw new Error("Import job was not created.");

  const inserts = out.map((r) =>
    db
      .prepare(
        `INSERT INTO import_rows (job_id, line_number, raw, normalized, classification, messages, match_software_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        job.id,
        r.line,
        JSON.stringify(r.raw),
        r.row ? JSON.stringify(r.row) : null,
        r.classification,
        JSON.stringify(r.messages),
        r.matchId,
      ),
  );
  for (let i = 0; i < inserts.length; i += 100) await db.batch(inserts.slice(i, i + 100));
  await auditStatement(db, {
    actorId: actor.id,
    action: "import.preview",
    entityType: "import",
    entityId: job.id,
    summary: `${file.name}: ${out.length} rows (${count("new")} new, ${count("duplicate")} duplicate, ${count("conflict")} conflict, ${count("invalid")} invalid)`,
    ipHash: actor.ipHash ?? null,
  }).run();
  return { jobId: job.id };
}

export async function getJob(db: D1Database, id: number): Promise<ImportJob | null> {
  return db
    .prepare(
      `SELECT j.*, u.display_name AS created_by_name FROM import_jobs j LEFT JOIN users u ON u.id = j.created_by WHERE j.id = ?`,
    )
    .bind(id)
    .first<ImportJob>();
}

export async function listJobs(db: D1Database, limit = 50): Promise<ImportJob[]> {
  return (
    await db
      .prepare(
        `SELECT j.*, u.display_name AS created_by_name FROM import_jobs j LEFT JOIN users u ON u.id = j.created_by
         ORDER BY j.id DESC LIMIT ?`,
      )
      .bind(limit)
      .all<ImportJob>()
  ).results;
}

export async function listRows(
  db: D1Database,
  jobId: number,
  opts: { classification?: Classification | null; limit?: number; offset?: number } = {},
): Promise<{ rows: ImportRow[]; total: number }> {
  const where = opts.classification ? "job_id = ? AND classification = ?" : "job_id = ?";
  const binds: (string | number)[] = opts.classification ? [jobId, opts.classification] : [jobId];
  const total =
    (
      await db
        .prepare(`SELECT COUNT(*) AS n FROM import_rows WHERE ${where}`)
        .bind(...binds)
        .first<{ n: number }>()
    )?.n ?? 0;
  const rows = (
    await db
      .prepare(`SELECT * FROM import_rows WHERE ${where} ORDER BY line_number LIMIT ? OFFSET ?`)
      .bind(...binds, Math.min(opts.limit ?? 100, 500), opts.offset ?? 0)
      .all<ImportRow>()
  ).results;
  return { rows, total };
}

/** Categories the commit will create as drafts (names not matching any existing category by slug or name). */
export async function plannedCategories(db: D1Database, jobId: number): Promise<string[]> {
  const rows = (
    await db
      .prepare(
        `SELECT DISTINCT json_extract(normalized, '$.category') AS name FROM import_rows
         WHERE job_id = ? AND classification = 'new' AND committed = 0 AND json_extract(normalized, '$.category') IS NOT NULL`,
      )
      .bind(jobId)
      .all<{ name: string }>()
  ).results.map((r) => r.name);
  const map = await resolveCategories(db, rows);
  return rows.filter((n) => !map.has(n));
}

async function resolveCategories(db: D1Database, names: string[]): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  for (const name of new Set(names)) {
    const found = await db
      .prepare(
        "SELECT id FROM categories WHERE deleted_at IS NULL AND (slug = ? OR lower(name) = lower(?)) ORDER BY id LIMIT 1",
      )
      .bind(slugify(name), name)
      .first<{ id: number }>();
    if (found) map.set(name, found.id);
  }
  return map;
}

async function setStatus(
  db: D1Database,
  job: ImportJob,
  from: JobStatus[],
  to: JobStatus,
  actor: Actor,
  action: string,
) {
  const now = nowIso();
  const res = await db.batch([
    db
      .prepare(
        `UPDATE import_jobs SET status = ?, approved_by = CASE WHEN ? = 'approved' THEN ? ELSE approved_by END, updated_at = ?
         WHERE id = ? AND status IN (${from.map(() => "?").join(",")})`,
      )
      .bind(to, to, actor.id, now, job.id, ...from),
    auditStatement(
      db,
      {
        actorId: actor.id,
        action,
        entityType: "import",
        entityId: job.id,
        summary: job.filename,
        ipHash: actor.ipHash ?? null,
      },
      now,
    ),
  ]);
  if (!res[0]?.meta.changes) throw new WorkflowError(`Import #${job.id} is ${job.status}; it cannot be ${to}.`);
}

async function loadJob(db: D1Database, id: number): Promise<ImportJob> {
  const job = await getJob(db, id);
  if (!job) throw new NotFoundError(`Import #${id} not found.`);
  return job;
}

export async function approveJob(db: D1Database, id: number, actor: Actor): Promise<void> {
  assertCan(actor.role, "content.edit");
  await setStatus(db, await loadJob(db, id), ["previewed"], "approved", actor, "import.approve");
}

export async function cancelJob(db: D1Database, id: number, actor: Actor): Promise<void> {
  assertCan(actor.role, "content.edit");
  await setStatus(
    db,
    await loadJob(db, id),
    ["previewed", "approved", "committing"],
    "cancelled",
    actor,
    "import.cancel",
  );
}

export interface BatchResult {
  committed: number;
  skipped: number;
  remaining: number;
  status: JobStatus;
}

/**
 * Commits the next batch of `new` rows as drafts. Every batch is one atomic D1 transaction; each row records its
 * own committed state, so the job can be resumed or retried safely and a row is never created twice.
 */
export async function commitBatch(
  db: D1Database,
  id: number,
  actor: Actor,
  size = COMMIT_BATCH_SIZE,
): Promise<BatchResult> {
  assertCan(actor.role, "content.edit");
  const job = await loadJob(db, id);
  if (job.status !== "approved" && job.status !== "committing")
    throw new WorkflowError(
      job.status === "previewed" ? "Approve the import before committing it." : `Import #${id} is ${job.status}.`,
    );
  const pending = (
    await db
      .prepare(
        `SELECT * FROM import_rows WHERE job_id = ? AND classification = 'new' AND committed = 0 ORDER BY line_number LIMIT ?`,
      )
      .bind(id, Math.max(1, Math.min(size, COMMIT_BATCH_SIZE)))
      .all<ImportRow>()
  ).results;

  const now = nowIso();
  let skipped = 0;
  let committed = 0;
  if (pending.length > 0) {
    const rows = pending.map((p) => ({ p, row: JSON.parse(p.normalized ?? "null") as NormalizedRow }));
    // Re-check against records created since the preview; such rows are reclassified, never merged.
    const existing = await findExisting(db, {
      slugs: rows.map((r) => r.row.slug),
      domains: rows.map((r) => r.row.domain_normalized ?? ""),
      names: rows.map((r) => r.row.name_normalized),
    });
    const toCreate: typeof rows = [];
    const reclassify: D1PreparedStatement[] = [];
    for (const r of rows) {
      const c = classifyAgainst(r.row, existing);
      if (c.classification === "new") toCreate.push(r);
      else {
        skipped++;
        const msgs = [
          ...c.messages,
          { field: "_row", level: "warning", message: "A matching record was created after the preview." },
        ];
        reclassify.push(
          db
            .prepare(
              "UPDATE import_rows SET classification = ?, messages = ?, match_software_id = ? WHERE id = ? AND committed = 0",
            )
            .bind(c.classification, JSON.stringify(msgs), c.matchId, r.p.id),
        );
      }
    }

    // Unknown categories become draft categories (outside the row batch; creation is idempotent by slug).
    const catNames = toCreate.map((r) => r.row.category).filter((n): n is string => !!n);
    const cats = await resolveCategories(db, catNames);
    for (const name of new Set(catNames)) {
      if (cats.has(name)) continue;
      try {
        cats.set(
          name,
          await createRecord(
            db,
            "category",
            { name, slug: slugify(name), description: null, intro_blocks: "[]", sort_order: 0, noindex: 0 },
            actor,
            undefined,
          ),
        );
      } catch (e) {
        const again = await resolveCategories(db, [name]);
        const cid = again.get(name);
        if (!cid) throw e;
        cats.set(name, cid);
      }
    }

    const stmts: D1PreparedStatement[] = [...reclassify];
    for (const { p, row } of toCreate) {
      const catId = row.category ? (cats.get(row.category) ?? null) : null;
      const { stmts: create, ref } = createStatements(
        db,
        "software",
        {
          name: row.name,
          slug: row.slug,
          name_normalized: row.name_normalized,
          domain_normalized: row.domain_normalized,
          tagline: row.tagline,
          summary: row.summary,
          body_blocks: "[]",
          official_url: row.official_url,
          primary_category_id: catId,
          price_model: row.price_model,
          license: row.license,
          platforms: JSON.stringify(row.platforms),
          source_urls: JSON.stringify(row.source_urls),
          needs_verification: 1,
          editorial_notes: row.import_note,
          review_checklist: "{}",
          noindex: 0,
        },
        actor,
        catId ? { categoryIds: [catId] } : undefined,
        { importJobId: id, now },
      );
      stmts.push(
        ...create,
        db
          .prepare(
            `UPDATE import_rows SET committed = 1, result_software_id = ${ref.sql} WHERE id = ? AND committed = 0`,
          )
          .bind(...ref.binds, p.id),
        // Aborts the whole batch if a parallel request already committed this row.
        GUARD(db),
      );
    }
    stmts.push(GUARD_CLEAN(db));
    try {
      await runBatch(db, stmts);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await db
        .prepare("UPDATE import_jobs SET status = 'committing', last_error = ?, updated_at = ? WHERE id = ?")
        .bind(msg.slice(0, 500), nowIso(), id)
        .run();
      throw e;
    }
    committed = toCreate.length;
  }

  const counts = await db
    .prepare(
      `SELECT
         SUM(classification = 'new' AND committed = 0) AS remaining,
         SUM(committed = 1) AS committed,
         SUM(classification = 'new') AS new_rows,
         SUM(classification = 'duplicate') AS duplicate_rows,
         SUM(classification = 'conflict') AS conflict_rows
       FROM import_rows WHERE job_id = ?`,
    )
    .bind(id)
    .first<{ remaining: number; committed: number; new_rows: number; duplicate_rows: number; conflict_rows: number }>();
  const remaining = counts?.remaining ?? 0;
  const status: JobStatus = remaining > 0 ? "committing" : "completed";
  await db.batch([
    db
      .prepare(
        `UPDATE import_jobs SET status = ?, committed_rows = ?, new_rows = ?, duplicate_rows = ?, conflict_rows = ?,
           last_error = NULL, updated_at = ? WHERE id = ? AND status IN ('approved','committing')`,
      )
      .bind(
        status,
        counts?.committed ?? 0,
        counts?.new_rows ?? 0,
        counts?.duplicate_rows ?? 0,
        counts?.conflict_rows ?? 0,
        now,
        id,
      ),
    auditStatement(
      db,
      {
        actorId: actor.id,
        action: status === "completed" ? "import.complete" : "import.commit_batch",
        entityType: "import",
        entityId: id,
        summary: `${committed} drafts created, ${skipped} skipped, ${remaining} remaining`,
        ipHash: actor.ipHash ?? null,
      },
      now,
    ),
  ]);
  return { committed, skipped, remaining, status };
}

/** Runs batches until done (used by the seed script and tests; the admin UI calls one batch per request). */
export async function commitAll(db: D1Database, id: number, actor: Actor): Promise<BatchResult> {
  let total = 0;
  let skipped = 0;
  for (let i = 0; i < 1000; i++) {
    const r = await commitBatch(db, id, actor);
    total += r.committed;
    skipped += r.skipped;
    if (r.status === "completed") return { ...r, committed: total, skipped };
  }
  throw new Error("Import did not finish.");
}

/** Error report: one line per problem, with the original CSV line number and the original values. */
export async function errorReportCsv(db: D1Database, jobId: number): Promise<string> {
  const rows = (
    await db
      .prepare(
        `SELECT * FROM import_rows WHERE job_id = ? AND classification IN ('invalid','conflict','duplicate') ORDER BY line_number`,
      )
      .bind(jobId)
      .all<ImportRow>()
  ).results;
  const cols = [...new Set(rows.flatMap((r) => Object.keys(JSON.parse(r.raw) as Record<string, string>)))];
  const out: (string | number | null)[][] = [
    ["line", "result", "field", "problem", "existing_value", "csv_value", ...cols],
  ];
  for (const r of rows) {
    const raw = JSON.parse(r.raw) as Record<string, string>;
    const msgs = (JSON.parse(r.messages) as ImportMessage[]).filter(
      (m) => m.level === "error" || r.classification === "duplicate",
    );
    for (const m of msgs.length ? msgs : [{ field: "_row", message: "", level: "error" as const }])
      out.push([
        r.line_number,
        r.classification,
        m.field === "_row" ? "" : m.field,
        m.message,
        "current" in m ? (m.current ?? "") : "",
        "incoming" in m ? (m.incoming ?? "") : "",
        ...cols.map((c) => raw[c] ?? ""),
      ]);
  }
  return toCsv(out);
}

export function templateCsv(): string {
  return toCsv([
    templateCsvHeader(),
    [
      "Example Product",
      "example-product",
      "Note-taking",
      "https://example.com/",
      "A one-line description written by an editor.",
      "An original summary of what the product does and who it is for.",
      "freemium",
      "proprietary",
      "web|macos|windows",
      "https://example.com/pricing",
    ],
  ]);
}

export const COLUMN_HELP = COLUMNS;
