import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { readFileSync, readdirSync } from "node:fs";

/** Splits a migration file into statements (comments stripped; no string literal in our SQL contains "--" or ";\n"). */
export function splitSql(sql: string): string[] {
  return sql
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n")
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export interface TestDb {
  db: D1Database;
  bucket: R2Bucket;
  dispose: () => Promise<void>;
}

/** A real (workerd-backed) D1 database with all migrations applied, isolated per call. */
export async function createTestDb(): Promise<TestDb> {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: "export default { fetch() { return new Response('') } }",
      compatibilityDate: "2026-11-01",
      d1Databases: { DB: `test-${crypto.randomUUID()}` },
      r2Buckets: { MEDIA: `media-${crypto.randomUUID()}` },
    }),
  );
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  const bucket = (await mf.getR2Bucket("MEDIA")) as unknown as R2Bucket;
  for (const file of readdirSync("migrations").sort()) {
    for (const stmt of splitSql(readFileSync(`migrations/${file}`, "utf8"))) await db.prepare(stmt).run();
  }
  return { db, bucket, dispose: () => mf.dispose() };
}

/** Inserts a user directly with a cheap hash (tests that exercise login use createUser instead). */
export async function insertUser(db: D1Database, role: string, email = `${role}@example.test`): Promise<number> {
  const now = new Date().toISOString();
  const res = await db
    .prepare(
      "INSERT INTO users (email, display_name, password_hash, role, created_at, updated_at) VALUES (?, ?, 'x', ?, ?, ?)",
    )
    .bind(email, role, role, now, now)
    .run();
  return Number(res.meta.last_row_id);
}
