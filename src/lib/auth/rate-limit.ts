import { nowIso } from "../time";

/**
 * Fixed-window counter in D1. Returns true when the request is allowed.
 * A single upsert statement keeps it race-tolerant without a read-modify-write cycle.
 */
export async function rateLimit(
  db: D1Database,
  bucket: string,
  limit: number,
  windowMs: number,
  now = nowIso(),
): Promise<boolean> {
  const windowStartCutoff = new Date(Date.parse(now) - windowMs).toISOString();
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (bucket, count, window_start) VALUES (?1, 1, ?2)
       ON CONFLICT(bucket) DO UPDATE SET
         count = CASE WHEN rate_limits.window_start <= ?3 THEN 1 ELSE rate_limits.count + 1 END,
         window_start = CASE WHEN rate_limits.window_start <= ?3 THEN ?2 ELSE rate_limits.window_start END
       RETURNING count`,
    )
    .bind(bucket, now, windowStartCutoff)
    .first<{ count: number }>();
  return (row?.count ?? 1) <= limit;
}
