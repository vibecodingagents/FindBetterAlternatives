/**
 * Imports data/seed-products.csv through the same pipeline as the admin Bulk import screen
 * (dry run → approval → batched commit). Every record is created as an unpublished draft that needs review.
 * Re-running is safe: already-imported products are classified as duplicates and skipped.
 *
 *   npm run seed:import -- --email admin@example.com          # local D1 used by `wrangler dev`
 *
 * Remote databases (staging/production) are not written by this script: upload the same CSV in
 * Admin → Bulk import, so the import is attributed, previewed and approved by a signed-in editor.
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { getPlatformProxy } from "wrangler";
import { approveJob, commitAll, createImportJob, getJob } from "../src/lib/import/jobs";
import { isRole } from "../src/lib/auth/permissions";

const { values } = parseArgs({
  options: {
    email: { type: "string" },
    file: { type: "string", default: "data/seed-products.csv" },
    env: { type: "string", default: "local" },
  },
});
if (values.env !== "local") {
  console.error("Only --env local is supported. For staging/production use Admin → Bulk import with the same file.");
  process.exit(1);
}

const proxy = await getPlatformProxy<{ DB: D1Database }>({ persist: true });
try {
  const db = proxy.env.DB;
  const user = values.email
    ? await db
        .prepare("SELECT id, role FROM users WHERE email = ? AND is_active = 1")
        .bind(values.email.toLowerCase())
        .first<{ id: number; role: string }>()
    : await db
        .prepare("SELECT id, role FROM users WHERE role = 'admin' AND is_active = 1 ORDER BY id LIMIT 1")
        .first<{ id: number; role: string }>();
  if (!user || !isRole(user.role)) throw new Error("No active admin user found. Run `npm run admin:create` first.");
  const actor = { id: user.id, role: user.role };

  const bytes = new Uint8Array(readFileSync(values.file));
  const { jobId } = await createImportJob(db, { name: values.file.split("/").at(-1) ?? "seed.csv", bytes }, actor);
  const preview = await getJob(db, jobId);
  console.log(
    `Import #${jobId} preview: ${preview?.total_rows} rows — ${preview?.new_rows} new, ${preview?.duplicate_rows} duplicate, ` +
      `${preview?.conflict_rows} conflict, ${preview?.invalid_rows} invalid.`,
  );
  await approveJob(db, jobId, actor);
  const result = await commitAll(db, jobId, actor);
  const totals = await db
    .prepare(
      `SELECT SUM(status = 'draft') AS drafts, SUM(status IN ('published','needs_update')) AS live, COUNT(*) AS total
       FROM software WHERE deleted_at IS NULL`,
    )
    .first<{ drafts: number; live: number; total: number }>();
  console.log(
    `Created ${result.committed} drafts (${result.skipped} skipped at commit). Job status: ${result.status}.`,
  );
  console.log(
    `Software now: ${totals?.total ?? 0} total, ${totals?.drafts ?? 0} drafts, ${totals?.live ?? 0} published.`,
  );
} finally {
  await proxy.dispose();
}
