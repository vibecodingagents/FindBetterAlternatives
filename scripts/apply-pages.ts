/**
 * Creates the CMS pages in data/pages/*.json (e.g. the privacy policy) through the admin's own "Create page" form,
 * so they get the same validation, revisions and audit log as a page made by hand.
 *
 *   FBA_EMAIL=you@example.com FBA_PASSWORD_FILE=/path/to/password.txt \
 *     npx tsx scripts/apply-pages.ts --base https://staging.example.com [--dry-run] [--publish]
 *
 * Optional: FBA_TOTP=123456 for accounts with two-factor sign-in; NODE_USE_ENV_PROXY=1 behind an HTTPS proxy.
 * A page whose slug already exists is never changed, so re-running never overwrites an editor's work. Without
 * --publish the new page stays a draft; with it, the page is submitted, approved and published.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

interface PageFile {
  template: string;
  slug: string;
  title: string;
  excerpt?: string;
  seo_title?: string;
  seo_description?: string;
  body_blocks: unknown[];
}

const { values: args } = parseArgs({
  options: {
    base: { type: "string", default: "http://localhost:8787" },
    dir: { type: "string", default: "data/pages" },
    "dry-run": { type: "boolean", default: false },
    publish: { type: "boolean", default: false },
  },
});
const BASE = (args.base ?? "").replace(/\/$/, "");

const cookies = new Map<string, string>();
async function req(path: string, form?: URLSearchParams) {
  const headers = new Headers();
  if (cookies.size) headers.set("cookie", [...cookies].map(([k, v]) => `${k}=${v}`).join("; "));
  if (form) {
    headers.set("content-type", "application/x-www-form-urlencoded");
    headers.set("origin", BASE);
  }
  const res = await fetch(BASE + path, {
    method: form ? "POST" : "GET",
    body: form ? form.toString() : null,
    headers,
    redirect: "manual",
  });
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(";");
    const [k, ...v] = (pair ?? "").split("=");
    if (k && v.join("=")) cookies.set(k.trim(), v.join("="));
  }
  return { res, text: await res.text() };
}
const csrfOf = (h: string) => h.match(/name="csrf-token" content="([^"]+)"/)?.[1] ?? "";
const versionOf = (h: string) => h.match(/name="version" value="(\d+)"/)?.[1] ?? "";
const alertText = (h: string) =>
  (h.match(/role="alert"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const email = process.env["FBA_EMAIL"];
const pwFile = process.env["FBA_PASSWORD_FILE"];
const password = pwFile
  ? (readFileSync(pwFile, "utf8").match(/Password:\s*(\S+)/)?.[1] ?? readFileSync(pwFile, "utf8").trim())
  : process.env["FBA_PASSWORD"];
if (!email || !password) {
  console.error("Set FBA_EMAIL and FBA_PASSWORD (or FBA_PASSWORD_FILE).");
  process.exit(1);
}
const pages = readdirSync(args.dir ?? "")
  .filter((f) => f.endsWith(".json"))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(args.dir ?? "", f), "utf8")) as PageFile);

const login = await req("/admin/login/", new URLSearchParams({ email, password }));
let loc = login.res.headers.get("location") ?? "";
if (loc.startsWith("/admin/login/mfa/")) {
  const code = process.env["FBA_TOTP"];
  if (!code) throw new Error("This account uses two-factor sign-in: set FBA_TOTP to a current code.");
  const page = await req("/admin/login/mfa/");
  loc =
    (await req("/admin/login/mfa/", new URLSearchParams({ code, _csrf: csrfOf(page.text) }))).res.headers.get(
      "location",
    ) ?? "";
}
if (login.res.status !== 303 || loc.startsWith("/admin/login"))
  throw new Error(`Sign-in failed (${login.res.status}).`);

const tally = { created: 0, published: 0, skipped: 0, failed: 0 };
for (const p of pages) {
  try {
    const list = await req(`/admin/pages/?q=${encodeURIComponent(p.slug)}`);
    // The admin list shows each page's public URL; the homepage (template "home") is listed as "/".
    const exists =
      p.template === "home"
        ? />\s*\/\s*</.test(list.text)
        : new RegExp(`/${p.slug}/<`).test(list.text) || new RegExp(`>/${p.slug}/`).test(list.text);
    if (exists) {
      console.log(`skip  ${p.slug}: a page with this URL already exists`);
      tally.skipped++;
      continue;
    }
    if (args["dry-run"]) {
      console.log(`plan  ${p.slug} (${p.body_blocks.length} blocks)`);
      continue;
    }
    const form = await req("/admin/pages/new/");
    const f = new URLSearchParams({
      _csrf: csrfOf(form.text),
      template: p.template,
      title: p.title,
      slug: p.slug,
      excerpt: p.excerpt ?? "",
      body_blocks: JSON.stringify(p.body_blocks),
      seo_title: p.seo_title ?? "",
      seo_description: p.seo_description ?? "",
    });
    const created = await req("/admin/pages/new/", f);
    const editPath = created.res.headers.get("location")?.replace(/\?.*$/, "") ?? "";
    if (created.res.status !== 303 || !/^\/admin\/pages\/\d+\/$/.test(editPath))
      throw new Error(`create failed (${created.res.status}): ${alertText(created.text).slice(0, 300)}`);
    tally.created++;
    if (args.publish) {
      for (const action of ["submit", "approve", "publish"]) {
        const page = await req(editPath);
        const r = await req(
          editPath,
          new URLSearchParams({ op: "workflow", action, version: versionOf(page.text), _csrf: csrfOf(page.text) }),
        );
        if (r.res.status !== 200) throw new Error(`${action} failed: ${alertText(r.text).slice(0, 300)}`);
      }
      tally.published++;
    }
    console.log(`ok    ${p.slug} → ${editPath}`);
  } catch (e) {
    tally.failed++;
    console.log(`FAIL  ${p.slug}: ${(e as Error).message}`);
  }
}
console.log(JSON.stringify(tally));
if (tally.failed) process.exit(1);
