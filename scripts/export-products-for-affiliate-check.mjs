// Read-only: lists every product (published and drafts) from the production and staging databases for
// scripts/check-affiliate-programs.mjs. Runs SELECTs only. Output: out/products.json.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const SQL = `SELECT s.slug, s.name, s.status, coalesce(s.official_url,'') AS official_url,
  CASE WHEN c.id=20 OR c.parent_id=20 THEN 'AI tool' ELSE 'Software' END AS type
  FROM software s LEFT JOIN categories c ON c.id=s.primary_category_id WHERE s.deleted_at IS NULL`;
function query(env) {
  const out = execFileSync(
    "npx",
    ["wrangler", "d1", "execute", "DB", "--env", env, "--remote", "--json", "--command", SQL, "-c", "wrangler.jsonc"],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] },
  );
  return JSON.parse(out.slice(out.indexOf("[")))[0]?.results ?? [];
}
const main = query("production");
const staging = query("staging");
const bySlug = new Map();
for (const r of main) bySlug.set(r.slug, { ...r, status_main: r.status, status_staging: "" });
for (const r of staging) {
  const e = bySlug.get(r.slug);
  if (e) e.status_staging = r.status;
  else bySlug.set(r.slug, { ...r, status_main: "", status_staging: r.status });
}
const products = [...bySlug.values()]
  .map(({ status: _status, ...r }) => r)
  .sort((a, b) => a.name.localeCompare(b.name));
mkdirSync("out", { recursive: true });
writeFileSync("out/products.json", JSON.stringify(products, null, 1));
console.log(`main ${main.length}, staging ${staging.length}, combined ${products.length}`);
