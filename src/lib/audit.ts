import { nowIso } from "./time";

export interface AuditEntry {
  actorId: number | null;
  action: string;
  entityType?: string | null;
  entityId?: number | null;
  summary?: string | null;
  ipHash?: string | null;
}

export function auditStatement(db: D1Database, e: AuditEntry, now = nowIso()): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, summary, ip_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      e.actorId,
      e.action,
      e.entityType ?? null,
      e.entityId ?? null,
      e.summary?.slice(0, 500) ?? null,
      e.ipHash ?? null,
      now,
    );
}

export async function audit(db: D1Database, e: AuditEntry): Promise<void> {
  await auditStatement(db, e).run();
}

export interface AuditRow {
  id: number;
  actor_id: number | null;
  actor_name: string | null;
  action: string;
  entity_type: string | null;
  entity_id: number | null;
  summary: string | null;
  created_at: string;
}

export async function listAudit(
  db: D1Database,
  opts: { entityType?: string; entityId?: number; limit?: number; offset?: number } = {},
): Promise<AuditRow[]> {
  const where: string[] = [];
  const binds: (string | number)[] = [];
  if (opts.entityType) {
    where.push("a.entity_type = ?");
    binds.push(opts.entityType);
  }
  if (opts.entityId !== undefined) {
    where.push("a.entity_id = ?");
    binds.push(opts.entityId);
  }
  const sql = `SELECT a.id, a.actor_id, u.display_name AS actor_name, a.action, a.entity_type, a.entity_id, a.summary, a.created_at
    FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY a.id DESC LIMIT ? OFFSET ?`;
  const res = await db
    .prepare(sql)
    .bind(...binds, Math.min(opts.limit ?? 100, 500), opts.offset ?? 0)
    .all<AuditRow>();
  return res.results;
}
