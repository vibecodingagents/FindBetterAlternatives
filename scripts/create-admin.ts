/**
 * Bootstrap an administrator account (ADR-003: no default credentials).
 *
 *   ADMIN_PASSWORD='...' npx tsx scripts/create-admin.ts --email you@example.com --name "Your Name"
 *   ... --env staging     # writes SQL and prints the wrangler command to run against the remote database
 *
 * If ADMIN_PASSWORD is not set, a strong random password is generated and printed once.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { hashPassword, validatePasswordStrength } from "../src/lib/auth/password";
import { randomToken } from "../src/lib/auth/crypto";
import { isRole } from "../src/lib/auth/permissions";

const { values } = parseArgs({
  options: {
    email: { type: "string" },
    name: { type: "string" },
    role: { type: "string", default: "admin" },
    env: { type: "string", default: "local" },
  },
});
const email = values.email?.trim().toLowerCase();
if (!email || !values.name) {
  console.error(
    'Usage: npx tsx scripts/create-admin.ts --email you@example.com --name "Your Name" [--env local|staging|production]',
  );
  process.exit(1);
}
if (!isRole(values.role)) throw new Error(`Unknown role ${values.role}`);
const generated = !process.env["ADMIN_PASSWORD"];
const password = process.env["ADMIN_PASSWORD"] ?? randomToken(18);
const weak = validatePasswordStrength(password);
if (weak) throw new Error(weak);

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const now = new Date().toISOString();
const sql = `INSERT INTO users (email, display_name, password_hash, role, created_at, updated_at)
VALUES (${q(email)}, ${q(values.name)}, ${q(await hashPassword(password))}, ${q(values.role)}, ${q(now)}, ${q(now)})
ON CONFLICT(email) DO NOTHING;
INSERT INTO audit_logs (actor_id, action, entity_type, summary, created_at) VALUES (NULL, 'user.bootstrap', 'user', ${q(email)}, ${q(now)});
`;
const file = join(mkdtempSync(join(tmpdir(), "fba-admin-")), "create-admin.sql");
writeFileSync(file, sql, { mode: 0o600 });

if (values.env === "local") {
  execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--local", "--file", file], { stdio: "inherit" });
  console.log(`\nCreated ${values.role} ${email} in the local database.`);
} else {
  console.log(`SQL written to ${file}. To apply (requires Cloudflare access and owner approval):\n`);
  console.log(`  npx wrangler d1 execute DB --env ${values.env} --remote --file ${file}\n`);
}
if (generated) console.log(`Generated password (shown once): ${password}`);
