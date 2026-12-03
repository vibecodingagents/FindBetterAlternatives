import { nowIso } from "./time";

export interface RedirectRow {
  id: number;
  from_path: string;
  to_path: string;
  status_code: number;
  created_at: string;
}

export async function findRedirect(db: D1Database, path: string): Promise<RedirectRow | null> {
  return db
    .prepare("SELECT id, from_path, to_path, status_code, created_at FROM redirects WHERE from_path = ?")
    .bind(path)
    .first<RedirectRow>();
}

export async function listRedirects(db: D1Database): Promise<RedirectRow[]> {
  return (await db.prepare("SELECT * FROM redirects ORDER BY created_at DESC LIMIT 500").all<RedirectRow>()).results;
}

/** Normalises an internal path: leading slash, trailing slash, no query, no protocol-relative. */
export function normalizePath(p: string): string | null {
  const v = p.trim();
  if (!v.startsWith("/") || v.startsWith("//") || /[\s\\?#]/.test(v)) return null;
  return v.endsWith("/") ? v : `${v}/`;
}

/**
 * Statements that point `from` at `to`, collapse any chains that ended at `from`,
 * and drop a redirect that would shadow the live `to` page.
 */
export function redirectStatements(
  db: D1Database,
  from: string,
  to: string,
  actorId: number | null,
  now = nowIso(),
): D1PreparedStatement[] {
  return [
    db.prepare("DELETE FROM redirects WHERE from_path = ?").bind(to),
    db.prepare("UPDATE redirects SET to_path = ? WHERE to_path = ?").bind(to, from),
    db
      .prepare(
        `INSERT INTO redirects (from_path, to_path, status_code, created_by, created_at) VALUES (?, ?, 301, ?, ?)
         ON CONFLICT(from_path) DO UPDATE SET to_path = excluded.to_path`,
      )
      .bind(from, to, actorId, now),
  ];
}
