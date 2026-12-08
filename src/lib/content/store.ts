import { assertCan, type Role } from "../auth/permissions";
import { ConflictError, NotFoundError, ValidationError, WorkflowError } from "../errors";
import { redirectStatements } from "../redirects";
import { nowIso } from "../time";
import { editPermissionFor, isPublicStatus, planTransition, type Status, type WorkflowAction } from "../workflow";
import { editableColumns, ENTITIES, publicPaths, type EntityType, type Row, type SqlValue } from "./entities";
import { readinessProblems } from "./readiness";
import { assertShareImage } from "./share-media";
import { parentSlugSql } from "../ai-tools/paths";

export interface Actor {
  id: number;
  role: Role;
  ipHash?: string | null;
}

/** Extra data saved alongside a record (currently: software ↔ category links). */
export interface Relations {
  categoryIds?: number[];
}

export type IdRef = { sql: string; binds: SqlValue[] };

export const GUARD = (db: D1Database) => db.prepare("INSERT INTO write_guards (ok) VALUES (changes())");
export const GUARD_CLEAN = (db: D1Database) => db.prepare("DELETE FROM write_guards");

function snapshotSql(type: EntityType): string {
  const def = ENTITIES[type];
  const pairs = def.columns.map((c) => `'${c}', ${def.table}.${c}`);
  if (type === "software")
    pairs.push(
      "'category_ids', json((SELECT json_group_array(category_id) FROM software_categories WHERE software_id = software.id))",
    );
  return `json_object(${pairs.join(", ")})`;
}

function revisionStmt(db: D1Database, type: EntityType, ref: IdRef, actor: Actor, now: string) {
  const t = ENTITIES[type].table;
  return db
    .prepare(
      `INSERT INTO revisions (entity_type, entity_id, version, snapshot, actor_id, created_at)
       SELECT ?, id, version, ${snapshotSql(type)}, ?, ? FROM ${t} WHERE id = ${ref.sql}`,
    )
    .bind(type, actor.id, now, ...ref.binds);
}

function auditRefStmt(
  db: D1Database,
  type: EntityType,
  ref: IdRef,
  action: string,
  summary: string,
  actor: Actor,
  now: string,
) {
  return db
    .prepare(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, summary, ip_hash, created_at)
       VALUES (?, ?, ?, ${ref.sql}, ?, ?, ?)`,
    )
    .bind(actor.id, action, type, ...ref.binds, summary.slice(0, 500), actor.ipHash ?? null, now);
}

function relationStmts(db: D1Database, type: EntityType, ref: IdRef, rel: Relations | undefined) {
  if (type !== "software" || !rel?.categoryIds) return [];
  return [
    db.prepare(`DELETE FROM software_categories WHERE software_id = ${ref.sql}`).bind(...ref.binds),
    ...[...new Set(rel.categoryIds)].map((cid) =>
      db
        .prepare(`INSERT INTO software_categories (software_id, category_id) VALUES (${ref.sql}, ?)`)
        .bind(...ref.binds, cid),
    ),
  ];
}

/** Keeps public FTS in step with the record: only live, non-deleted software is ever indexed. */
export function searchSyncStmts(db: D1Database, ref: IdRef): D1PreparedStatement[] {
  return [
    db.prepare(`DELETE FROM software_fts WHERE software_id = ${ref.sql}`).bind(...ref.binds),
    db
      .prepare(
        `INSERT INTO software_fts (software_id, name, tagline, summary)
         SELECT id, name, coalesce(tagline, ''), coalesce(summary, '') FROM software
         WHERE id = ${ref.sql} AND status IN ('published','needs_update') AND deleted_at IS NULL`,
      )
      .bind(...ref.binds),
  ];
}

function translateDbError(err: unknown): never {
  const msg = err instanceof Error ? err.message : String(err);
  if (/CHECK constraint failed: (write_guards|ok = 1)/.test(msg)) throw new ConflictError();
  if (/UNIQUE constraint failed: (software|categories|comparisons|pages)\.(slug|template)/.test(msg))
    throw new ValidationError({ slug: "This URL slug is already used by another record." });
  if (msg.includes("UNIQUE constraint failed: comparisons.software_a_id"))
    throw new ValidationError({ software_b_id: "A comparison between these two products already exists." });
  if (msg.includes("FOREIGN KEY constraint failed"))
    throw new ValidationError({ _form: "A referenced record (category, software or user) no longer exists." });
  throw err;
}

export async function runBatch(db: D1Database, stmts: D1PreparedStatement[]) {
  try {
    return await db.batch(stmts);
  } catch (e) {
    translateDbError(e);
  }
}

/** Categories also carry `parent_slug`, which decides their public URL (see lib/ai-tools/paths.ts). */
const extraCols = (type: EntityType) => (type === "category" ? `, ${parentSlugSql("t")} AS parent_slug` : "");

export async function getRecord(db: D1Database, type: EntityType, id: number): Promise<Row | null> {
  return db
    .prepare(`SELECT t.*${extraCols(type)} FROM ${ENTITIES[type].table} t WHERE t.id = ?`)
    .bind(id)
    .first<Row>();
}

async function getLive(db: D1Database, type: EntityType, id: number): Promise<Row> {
  const rec = await getRecord(db, type, id);
  if (!rec || rec["deleted_at"]) throw new NotFoundError(`${ENTITIES[type].label} #${id} not found.`);
  return rec;
}

function assertEditable(type: EntityType, values: Row) {
  const allowed = new Set(editableColumns(type));
  for (const k of Object.keys(values)) if (!allowed.has(k)) throw new Error(`Column ${k} is not editable on ${type}`);
}

function keyRef(type: EntityType, values: Row): IdRef {
  const t = ENTITIES[type].table;
  if (type === "page")
    return {
      sql: `(SELECT id FROM pages WHERE template = ? AND slug = ? AND deleted_at IS NULL)`,
      binds: [values["template"] ?? null, values["slug"] ?? null],
    };
  return { sql: `(SELECT id FROM ${t} WHERE slug = ? AND deleted_at IS NULL)`, binds: [values["slug"] ?? null] };
}

/**
 * Statements that create a draft (insert, relations, revision 1, audit) addressed by slug, so callers such as the
 * bulk importer can add their own statements to the same atomic batch.
 */
export function createStatements(
  db: D1Database,
  type: EntityType,
  values: Row,
  actor: Actor,
  rel?: Relations,
  extra: { importJobId?: number; now?: string } = {},
): { stmts: D1PreparedStatement[]; ref: IdRef } {
  assertCan(actor.role, "content.edit");
  const v = { ...values };
  const template = type === "page" ? v["template"] : undefined;
  delete v["template"];
  assertEditable(type, v);
  const now = extra.now ?? nowIso();
  const cols: Row = {
    ...v,
    status: "draft",
    version: 1,
    created_by: actor.id,
    updated_by: actor.id,
    created_at: now,
    updated_at: now,
  };
  if (type === "page") cols["template"] = template ?? null;
  if (extra.importJobId !== undefined) cols["import_job_id"] = extra.importJobId;
  const names = Object.keys(cols);
  const ref = keyRef(type, cols);
  return {
    ref,
    stmts: [
      db
        .prepare(
          `INSERT INTO ${ENTITIES[type].table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`,
        )
        .bind(...names.map((n) => cols[n] ?? null)),
      ...relationStmts(db, type, ref, rel),
      revisionStmt(db, type, ref, actor, now),
      auditRefStmt(
        db,
        type,
        ref,
        extra.importJobId !== undefined ? `${type}.import` : `${type}.create`,
        String(cols[ENTITIES[type].titleColumn] ?? ""),
        actor,
        now,
      ),
    ],
  };
}

/** Creates a draft. Insert, relations, revision 1 and audit entry commit atomically. */
export async function createRecord(
  db: D1Database,
  type: EntityType,
  values: Row,
  actor: Actor,
  rel?: Relations,
  extra: { importJobId?: number } = {},
): Promise<number> {
  // Every save path (admin forms, import, scripts) gets the same share image check.
  await assertShareImage(db, values["og_media_id"]);
  const { stmts, ref } = createStatements(db, type, values, actor, rel, extra);
  await runBatch(db, stmts);
  const created = await db
    .prepare(`SELECT id FROM ${ENTITIES[type].table} WHERE id = ${ref.sql}`)
    .bind(...ref.binds)
    .first<{ id: number }>();
  if (!created) throw new Error("Record was not created.");
  return created.id;
}

/** Saves edits with optimistic locking. A stale `expectedVersion` throws ConflictError and changes nothing. */
export async function updateRecord(
  db: D1Database,
  type: EntityType,
  id: number,
  expectedVersion: number,
  values: Row,
  actor: Actor,
  rel?: Relations,
  action = "update",
): Promise<void> {
  const rec = await getLive(db, type, id);
  assertCan(actor.role, editPermissionFor(String(rec["status"])));
  if (Number(rec["version"]) !== expectedVersion) throw new ConflictError();
  assertEditable(type, values);
  await assertShareImage(db, values["og_media_id"]);
  const now = nowIso();
  const ref: IdRef = { sql: "?", binds: [id] };
  const sets = Object.keys(values);
  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE ${ENTITIES[type].table} SET ${sets.map((c) => `${c} = ?`).join(", ")}${sets.length ? ", " : ""}
         version = version + 1, updated_by = ?, updated_at = ? WHERE id = ? AND version = ? AND deleted_at IS NULL`,
      )
      .bind(...sets.map((c) => values[c] ?? null), actor.id, now, id, expectedVersion),
    GUARD(db),
    ...relationStmts(db, type, ref, rel),
  ];
  // Slug change on a page that has ever been public: keep old URLs working (301) and collapse chains.
  const newRec = { ...rec, ...values };
  if (rec["published_at"]) {
    const before = publicPaths(type, rec);
    const after = publicPaths(type, newRec);
    before.forEach((from, i) => {
      const to = after[i];
      if (to && from !== to) stmts.push(...redirectStatements(db, from, to, actor.id, now));
    });
  }
  if (type === "software") stmts.push(...searchSyncStmts(db, ref));
  stmts.push(
    revisionStmt(db, type, ref, actor, now),
    auditRefStmt(db, type, ref, `${type}.${action}`, `v${expectedVersion + 1}: ${sets.join(", ")}`, actor, now),
    GUARD_CLEAN(db),
  );
  await runBatch(db, stmts);
}

/** Applies a workflow action (submit, approve, publish, …) atomically and idempotently. */
export async function transitionRecord(
  db: D1Database,
  type: EntityType,
  id: number,
  expectedVersion: number,
  action: WorkflowAction,
  actor: Actor,
): Promise<Status> {
  const rec = await getLive(db, type, id);
  if (Number(rec["version"]) !== expectedVersion) throw new ConflictError();
  // Idempotent publish: publishing something already live is a no-op.
  if (action === "publish" && rec["status"] === "published") return "published";
  const plan = planTransition(String(rec["status"]), action, actor.role);
  if (!plan.ok) throw new WorkflowError(plan.reason);
  if (action === "approve" || action === "publish") {
    const problems = await readinessProblems(db, type, rec, action);
    if (problems.length) throw new WorkflowError(`Not ready to ${action}: ${problems.join(" ")}`);
  }
  const now = nowIso();
  const ref: IdRef = { sql: "?", binds: [id] };
  const extraSets: string[] = [];
  const extraBinds: SqlValue[] = [];
  if (action === "approve") {
    extraSets.push("reviewed_by = ?", "reviewed_at = ?");
    extraBinds.push(actor.id, now);
  }
  if (action === "publish") {
    extraSets.push("published_at = ?");
    extraBinds.push(now);
  }
  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE ${ENTITIES[type].table} SET status = ?, ${extraSets.map((s) => `${s}, `).join("")}
         version = version + 1, updated_by = ?, updated_at = ? WHERE id = ? AND version = ? AND deleted_at IS NULL`,
      )
      .bind(plan.to, ...extraBinds, actor.id, now, id, expectedVersion),
    GUARD(db),
  ];
  if (type === "software") stmts.push(...searchSyncStmts(db, ref));
  stmts.push(
    revisionStmt(db, type, ref, actor, now),
    auditRefStmt(db, type, ref, `${type}.${action}`, `${String(rec["status"])} → ${plan.to}`, actor, now),
    GUARD_CLEAN(db),
  );
  await runBatch(db, stmts);
  return plan.to;
}

export type CategoryMoveMode = "move" | "add";

/**
 * Changes a product's categories (the admin bulk "Move to category" / "Also add to category" actions).
 * "move" makes the target the primary category and drops the old primary from its category list;
 * "add" keeps the primary and adds the target as an extra category. Goes through updateRecord, so it is
 * versioned, audited and permission-checked like a manual edit. A live product can only go into a live category.
 */
export async function setSoftwareCategory(
  db: D1Database,
  id: number,
  expectedVersion: number,
  categoryId: number,
  mode: CategoryMoveMode,
  actor: Actor,
): Promise<"moved" | "added" | "unchanged"> {
  const rec = await getLive(db, "software", id);
  const cat = await db
    .prepare("SELECT status FROM categories WHERE id = ? AND deleted_at IS NULL")
    .bind(categoryId)
    .first<{ status: string }>();
  if (!cat) throw new NotFoundError("That category no longer exists.");
  if (isPublicStatus(String(rec["status"])) && !isPublicStatus(cat.status))
    throw new WorkflowError("Publish the category first: this product is live.");
  const current = (
    await db.prepare("SELECT category_id FROM software_categories WHERE software_id = ?").bind(id).all<{
      category_id: number;
    }>()
  ).results.map((r) => r.category_id);
  const primary = rec["primary_category_id"] as number | null;
  if (mode === "move") {
    if (primary === categoryId) return "unchanged";
    const ids = [...current.filter((c) => c !== primary && c !== categoryId), categoryId];
    await updateRecord(
      db,
      "software",
      id,
      expectedVersion,
      { primary_category_id: categoryId },
      actor,
      {
        categoryIds: ids,
      },
      "category_move",
    );
    return "moved";
  }
  if (primary === categoryId || current.includes(categoryId)) return "unchanged";
  const ids = [...current, ...(primary && !current.includes(primary) ? [primary] : []), categoryId];
  await updateRecord(db, "software", id, expectedVersion, {}, actor, { categoryIds: ids }, "category_add");
  return "added";
}

/** Soft delete: hidden everywhere, recoverable from Trash by an administrator. */
export async function softDeleteRecord(
  db: D1Database,
  type: EntityType,
  id: number,
  expectedVersion: number,
  actor: Actor,
) {
  const rec = await getLive(db, type, id);
  assertCan(actor.role, editPermissionFor(String(rec["status"])));
  if (type === "category") {
    // Deleting a category that products still use would leave their pages pointing at a missing category.
    const used = await db
      .prepare(
        `SELECT COUNT(*) AS n FROM software s WHERE s.deleted_at IS NULL AND (s.primary_category_id = ?1
           OR EXISTS (SELECT 1 FROM software_categories sc WHERE sc.software_id = s.id AND sc.category_id = ?1))`,
      )
      .bind(id)
      .first<{ n: number }>();
    if (used?.n)
      throw new WorkflowError(
        `${used.n} product(s) are still in this category. Move them first (Software → select → Move to category).`,
      );
    const children = await db
      .prepare("SELECT COUNT(*) AS n FROM categories WHERE parent_id = ? AND deleted_at IS NULL")
      .bind(id)
      .first<{ n: number }>();
    if (children?.n) throw new WorkflowError("Other categories use this one as their parent. Change them first.");
  }
  const now = nowIso();
  const ref: IdRef = { sql: "?", binds: [id] };
  await runBatch(db, [
    db
      .prepare(
        `UPDATE ${ENTITIES[type].table} SET deleted_at = ?, version = version + 1, updated_by = ?, updated_at = ?
         WHERE id = ? AND version = ? AND deleted_at IS NULL`,
      )
      .bind(now, actor.id, now, id, expectedVersion),
    GUARD(db),
    ...(type === "software" ? searchSyncStmts(db, ref) : []),
    auditRefStmt(db, type, ref, `${type}.delete`, String(rec[ENTITIES[type].titleColumn] ?? ""), actor, now),
    GUARD_CLEAN(db),
  ]);
}

/** Restores from Trash as a draft (restored content must be re-reviewed before it can go live again). */
export async function restoreRecord(db: D1Database, type: EntityType, id: number, actor: Actor) {
  assertCan(actor.role, "content.restore");
  const rec = await getRecord(db, type, id);
  if (!rec || !rec["deleted_at"]) throw new NotFoundError("Nothing to restore.");
  const now = nowIso();
  const ref: IdRef = { sql: "?", binds: [id] };
  await runBatch(db, [
    db
      .prepare(
        `UPDATE ${ENTITIES[type].table} SET deleted_at = NULL, status = 'draft', version = version + 1, updated_by = ?, updated_at = ?
         WHERE id = ? AND deleted_at IS NOT NULL`,
      )
      .bind(actor.id, now, id),
    GUARD(db),
    revisionStmt(db, type, ref, actor, now),
    auditRefStmt(db, type, ref, `${type}.restore`, "restored from trash as draft", actor, now),
    GUARD_CLEAN(db),
  ]);
}

export interface RevisionRow {
  id: number;
  version: number;
  actor_id: number | null;
  actor_name: string | null;
  created_at: string;
  snapshot: string;
}

export async function listRevisions(db: D1Database, type: EntityType, id: number): Promise<RevisionRow[]> {
  return (
    await db
      .prepare(
        `SELECT r.id, r.version, r.actor_id, u.display_name AS actor_name, r.created_at, r.snapshot
         FROM revisions r LEFT JOIN users u ON u.id = r.actor_id
         WHERE r.entity_type = ? AND r.entity_id = ? ORDER BY r.version DESC, r.id DESC LIMIT 200`,
      )
      .bind(type, id)
      .all<RevisionRow>()
  ).results;
}

/** Rolls content fields back to a revision as a new version (status is not changed). */
export async function rollbackRecord(
  db: D1Database,
  type: EntityType,
  id: number,
  revisionId: number,
  expectedVersion: number,
  actor: Actor,
): Promise<void> {
  const rev = await db
    .prepare("SELECT snapshot, version FROM revisions WHERE id = ? AND entity_type = ? AND entity_id = ?")
    .bind(revisionId, type, id)
    .first<{ snapshot: string; version: number }>();
  if (!rev) throw new NotFoundError("Revision not found.");
  const snap = JSON.parse(rev.snapshot) as Record<string, unknown>;
  const values: Row = {};
  for (const c of editableColumns(type)) {
    const v = snap[c];
    values[c] = typeof v === "string" || typeof v === "number" ? v : null;
  }
  const rel: Relations | undefined =
    type === "software" && Array.isArray(snap["category_ids"])
      ? { categoryIds: (snap["category_ids"] as unknown[]).filter((x): x is number => typeof x === "number") }
      : undefined;
  await updateRecord(db, type, id, expectedVersion, values, actor, rel, `rollback_to_v${rev.version}`);
}

export interface ListOptions {
  status?: string;
  q?: string;
  deleted?: boolean;
  categoryId?: number;
  template?: string;
  needsVerification?: boolean;
  limit?: number;
  offset?: number;
}

export async function listRecords(
  db: D1Database,
  type: EntityType,
  o: ListOptions = {},
): Promise<{ rows: Row[]; total: number }> {
  const def = ENTITIES[type];
  const where: string[] = [o.deleted ? "t.deleted_at IS NOT NULL" : "t.deleted_at IS NULL"];
  const binds: SqlValue[] = [];
  if (o.status) {
    where.push("t.status = ?");
    binds.push(o.status);
  }
  if (o.q) {
    where.push(`(t.${def.titleColumn} LIKE ? ESCAPE '\\' OR t.slug LIKE ? ESCAPE '\\')`);
    const like = `%${o.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    binds.push(like, like);
  }
  if (type === "software" && o.categoryId) {
    where.push(
      "(t.primary_category_id = ? OR EXISTS (SELECT 1 FROM software_categories sc WHERE sc.software_id = t.id AND sc.category_id = ?))",
    );
    binds.push(o.categoryId, o.categoryId);
  }
  if (type === "software" && o.needsVerification) where.push("t.needs_verification = 1");
  if (type === "page" && o.template) {
    where.push("t.template = ?");
    binds.push(o.template);
  }
  const w = where.join(" AND ");
  const total =
    (
      await db
        .prepare(`SELECT COUNT(*) AS n FROM ${def.table} t WHERE ${w}`)
        .bind(...binds)
        .first<{ n: number }>()
    )?.n ?? 0;
  const rows = (
    await db
      .prepare(
        `SELECT t.*${extraCols(type)}, u.display_name AS updated_by_name FROM ${def.table} t LEFT JOIN users u ON u.id = t.updated_by
         WHERE ${w} ORDER BY t.updated_at DESC, t.id DESC LIMIT ? OFFSET ?`,
      )
      .bind(...binds, Math.min(o.limit ?? 50, 200), o.offset ?? 0)
      .all<Row>()
  ).results;
  return { rows, total };
}

export type StatusCounts = Record<Status | "total", number>;

export async function statusCounts(db: D1Database, type: EntityType): Promise<StatusCounts> {
  const res = await db
    .prepare(`SELECT status, COUNT(*) AS n FROM ${ENTITIES[type].table} WHERE deleted_at IS NULL GROUP BY status`)
    .all<{ status: Status; n: number }>();
  const counts: StatusCounts = {
    total: 0,
    draft: 0,
    in_review: 0,
    approved: 0,
    published: 0,
    needs_update: 0,
    archived: 0,
  };
  for (const r of res.results) {
    counts[r.status] = r.n;
    counts.total += r.n;
  }
  return counts;
}

export { isPublicStatus };
