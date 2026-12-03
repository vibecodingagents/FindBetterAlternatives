/**
 * Applies the category drafts in data/launch-categories.json through the admin category forms
 * (validation, revisions and audit log as for a manual edit), then submits each to "In review".
 *
 *   FBA_EMAIL=you@example.com FBA_PASSWORD_FILE=/path/to/password.txt \
 *     npx tsx scripts/apply-category-drafts.ts --base https://staging.example.com [--dry-run] [--no-submit]
 *
 * Optional: FBA_TOTP=123456 for accounts with two-factor sign-in; NODE_USE_ENV_PROXY=1 behind an HTTPS proxy.
 * Only categories that are still drafts without a description are changed, so re-running never
 * overwrites an editor's work. The text is general buyer guidance and makes no claims about products.
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

interface CategoryDraft {
  slug: string;
  description: string;
  look_for: string[];
  seo_title: string;
  seo_description: string;
}

const { values: args } = parseArgs({
  options: {
    base: { type: "string", default: "http://localhost:8787" },
    file: { type: "string", default: "data/launch-categories.json" },
    "dry-run": { type: "boolean", default: false },
    "no-submit": { type: "boolean", default: false },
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
const decode = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&#x27;/g, "'")
    .replace(/&amp;/g, "&");
const inputTag = (h: string, n: string) =>
  [...h.matchAll(/<input\b[^>]*>/g)].map((m) => m[0]).find((t) => t.includes(`name="${n}"`));
const inputValue = (h: string, n: string) => decode(inputTag(h, n)?.match(/\bvalue="([^"]*)"/)?.[1] ?? "");
const checked = (h: string, n: string) => /\bchecked\b/.test(inputTag(h, n) ?? "");
const textarea = (h: string, n: string) =>
  decode(h.match(new RegExp(`<textarea\\b[^>]*name="${n}"[^>]*>([\\s\\S]*?)</textarea>`))?.[1] ?? "").trim();
const selected = (h: string, n: string) => {
  const body = h.match(new RegExp(`<select\\b[^>]*name="${n}"[^>]*>([\\s\\S]*?)</select>`))?.[1] ?? "";
  return decode(body.match(/<option\b[^>]*\bselected\b[^>]*>/)?.[0]?.match(/\bvalue="([^"]*)"/)?.[1] ?? "");
};
const csrfOf = (h: string) => h.match(/name="csrf-token" content="([^"]+)"/)?.[1] ?? "";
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
const drafts = JSON.parse(readFileSync(args.file ?? "", "utf8")) as CategoryDraft[];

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

const ids = new Map<string, number>();
for (let page = 1; page < 20; page++) {
  const { text } = await req(`/admin/categories/?page=${page}`);
  const rows = [...text.matchAll(/href="\/admin\/categories\/(\d+)\/"[\s\S]*?\/categories\/([a-z0-9-]+)\/<\/td>/g)];
  for (const m of rows) ids.set(m[2] ?? "", Number(m[1]));
  if (rows.length < 50) break;
}

const tally = { drafted: 0, submitted: 0, skipped: 0, failed: 0 };
for (const d of drafts) {
  const id = ids.get(d.slug);
  if (!id) {
    console.log(`FAIL  ${d.slug}: category not found`);
    tally.failed++;
    continue;
  }
  const path = `/admin/categories/${id}/`;
  try {
    const page = await req(path);
    if (textarea(page.text, "description")) {
      console.log(`skip  ${d.slug}: already has a description`);
      tally.skipped++;
      continue;
    }
    const f = new URLSearchParams({
      op: "save",
      version: inputValue(page.text, "version"),
      _csrf: csrfOf(page.text),
      name: inputValue(page.text, "name"),
      slug: inputValue(page.text, "slug"),
      description: d.description,
      intro_blocks: JSON.stringify([
        { type: "heading", level: 2, text: "What to look for" },
        { type: "rich_text", markdown: d.look_for.map((x) => `- ${x}`).join("\n") },
      ]),
      parent_id: selected(page.text, "parent_id"),
      sort_order: inputValue(page.text, "sort_order") || "0",
      seo_title: d.seo_title,
      seo_description: d.seo_description,
    });
    if (checked(page.text, "noindex")) f.set("noindex", "on");
    if (args["dry-run"]) {
      console.log(`plan  ${d.slug} (#${id})`);
      continue;
    }
    const saved = await req(path, f);
    if (saved.res.status !== 200 || (alertText(saved.text) && !/saved/i.test(alertText(saved.text))))
      throw new Error(`save failed (${saved.res.status}): ${alertText(saved.text).slice(0, 300)}`);
    tally.drafted++;
    if (!args["no-submit"]) {
      const fresh = await req(path);
      const r = await req(
        path,
        new URLSearchParams({
          op: "workflow",
          action: "submit",
          version: inputValue(fresh.text, "version"),
          _csrf: csrfOf(fresh.text),
        }),
      );
      if (r.res.status !== 200) throw new Error(`submit failed: ${alertText(r.text).slice(0, 200)}`);
      tally.submitted++;
    }
    console.log(`ok    ${d.slug}`);
  } catch (e) {
    tally.failed++;
    console.log(`FAIL  ${d.slug}: ${(e as Error).message}`);
  }
}
console.log(JSON.stringify(tally));
if (tally.failed) process.exit(1);
