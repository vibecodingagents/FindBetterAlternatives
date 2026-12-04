/**
 * Applies a category merge plan (default data/category-merge-2026-12.json) through the admin screens, so every
 * change is validated, versioned and audited like a manual edit:
 *
 *   1. renames or creates each target category, writes its text from data/launch-categories.json and publishes it
 *      (renaming a published category's slug adds a 301 from the old URL automatically);
 *   2. moves products with the Software list's "Move to category" bulk action (and "Also add to category");
 *   3. retires the leftover categories once they are empty (soft delete, recoverable from Trash) and adds a 301
 *      from each retired URL to its replacement.
 *
 *   FBA_EMAIL=you@example.com FBA_PASSWORD_FILE=/path/to/password.txt \
 *     npx tsx scripts/apply-category-merge.ts --base https://staging.example.com [--dry-run]
 *
 * Optional: FBA_TOTP=123456 for accounts with two-factor sign-in; NODE_USE_ENV_PROXY=1 behind an HTTPS proxy.
 * Safe to re-run: finished steps are detected and skipped. Needs an administrator (publish and delete rights).
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

interface Plan {
  categories: { from?: string; name: string; slug: string }[];
  move: Record<string, string[]>;
  add?: Record<string, string[]>;
  retire: { slug: string; redirect_to: string }[];
}
interface CategoryText {
  slug: string;
  description: string;
  look_for: string[];
  seo_title: string;
  seo_description: string;
}

const { values: args } = parseArgs({
  options: {
    base: { type: "string", default: "http://localhost:8787" },
    plan: { type: "string", default: "data/category-merge-2026-12.json" },
    texts: { type: "string", default: "data/launch-categories.json" },
    "dry-run": { type: "boolean", default: false },
  },
});
const BASE = (args.base ?? "").replace(/\/$/, "");
const DRY = args["dry-run"] ?? false;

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
const selected = (h: string, n: string) => {
  const body = h.match(new RegExp(`<select\\b[^>]*name="${n}"[^>]*>([\\s\\S]*?)</select>`))?.[1] ?? "";
  return decode(body.match(/<option\b[^>]*\bselected\b[^>]*>/)?.[0]?.match(/\bvalue="([^"]*)"/)?.[1] ?? "");
};
const csrfOf = (h: string) => h.match(/name="csrf-token" content="([^"]+)"/)?.[1] ?? "";
const alertText = (h: string) =>
  [...h.matchAll(/role="(?:alert|status)"[^>]*>([\s\S]*?)<\/div>/g)]
    .map((m) => (m[1] ?? "").replace(/<[^>]+>/g, " "))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
const workflowActions = (h: string) =>
  [...h.matchAll(/name="action" value="([a-z_]+)"/g)].map((m) => m[1] ?? "").filter(Boolean);

const email = process.env["FBA_EMAIL"];
const pwFile = process.env["FBA_PASSWORD_FILE"];
const password = pwFile
  ? (readFileSync(pwFile, "utf8").match(/Password:\s*(\S+)/)?.[1] ?? readFileSync(pwFile, "utf8").trim())
  : process.env["FBA_PASSWORD"];
if (!email || !password) {
  console.error("Set FBA_EMAIL and FBA_PASSWORD (or FBA_PASSWORD_FILE).");
  process.exit(1);
}
const plan = JSON.parse(readFileSync(args.plan ?? "", "utf8")) as Plan;
const texts = new Map(
  (JSON.parse(readFileSync(args.texts ?? "", "utf8")) as CategoryText[]).map((t) => [t.slug, t] as const),
);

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

let failed = 0;
const log = (tag: string, msg: string) => console.log(`${tag.padEnd(7)}${msg}`);
const fail = (msg: string) => {
  failed++;
  log("FAIL", msg);
};

async function categoryIds(): Promise<Map<string, number>> {
  const ids = new Map<string, number>();
  for (let page = 1; page < 20; page++) {
    const { text } = await req(`/admin/categories/?page=${page}`);
    const rows = [...text.matchAll(/href="\/admin\/categories\/(\d+)\/"[\s\S]*?\/categories\/([a-z0-9-]+)\/<\/td>/g)];
    for (const m of rows) ids.set(m[2] ?? "", Number(m[1]));
    if (rows.length < 50) break;
  }
  return ids;
}

async function softwareIds(): Promise<Map<string, number>> {
  const ids = new Map<string, number>();
  for (let page = 1; page < 20; page++) {
    const { text } = await req(`/admin/software/?page=${page}`);
    const rows = [...text.matchAll(/href="\/admin\/software\/(\d+)\/"[\s\S]*?<span[^>]*>\/([a-z0-9-]+)\/<\/span>/g)];
    for (const m of rows) ids.set(m[2] ?? "", Number(m[1]));
    if (rows.length < 50) break;
  }
  return ids;
}

/** The category form fields, with the plan's name/slug and the drafted text. */
function categoryForm(page: string, name: string, slug: string, t: CategoryText): URLSearchParams {
  const f = new URLSearchParams({
    _csrf: csrfOf(page),
    name,
    slug,
    description: t.description,
    intro_blocks: JSON.stringify([
      { type: "heading", level: 2, text: "What to look for" },
      { type: "rich_text", markdown: t.look_for.map((x) => `- ${x}`).join("\n") },
    ]),
    parent_id: selected(page, "parent_id"),
    sort_order: inputValue(page, "sort_order") || "0",
    og_media_id: selected(page, "og_media_id"),
    seo_title: t.seo_title,
    seo_description: t.seo_description,
  });
  if (checked(page, "noindex")) f.set("noindex", "on");
  return f;
}

/** Runs submit → approve → publish as far as needed. */
async function publish(id: number, slug: string) {
  const path = `/admin/categories/${id}/`;
  for (const action of ["submit", "approve", "publish"]) {
    const page = await req(path);
    const available = workflowActions(page.text);
    if (!available.includes(action)) continue;
    const r = await req(
      path,
      new URLSearchParams({
        op: "workflow",
        action,
        version: inputValue(page.text, "version"),
        _csrf: csrfOf(page.text),
      }),
    );
    if (r.res.status !== 200 || !/done/.test(alertText(r.text)))
      throw new Error(`${action} failed for ${slug}: ${alertText(r.text).slice(0, 200)}`);
  }
}

// ── 1. Target categories ──────────────────────────────────────────────────────
let cats = await categoryIds();
for (const c of plan.categories) {
  const t = texts.get(c.slug);
  if (!t) {
    fail(`${c.slug}: no text in ${args.texts}`);
    continue;
  }
  try {
    let id = cats.get(c.slug);
    if (id) {
      log("skip", `${c.slug}: exists (#${id})`);
    } else if (c.from && cats.get(c.from)) {
      id = cats.get(c.from) ?? 0;
      log("rename", `${c.from} → ${c.slug} "${c.name}" (#${id})`);
      if (!DRY) {
        const page = await req(`/admin/categories/${id}/`);
        const f = categoryForm(page.text, c.name, c.slug, t);
        f.set("op", "save");
        f.set("version", inputValue(page.text, "version"));
        const saved = await req(`/admin/categories/${id}/`, f);
        if (saved.res.status !== 200 || !/Saved\./.test(alertText(saved.text)))
          throw new Error(`save failed (${saved.res.status}): ${alertText(saved.text).slice(0, 300)}`);
      }
    } else {
      log("create", `${c.slug} "${c.name}"`);
      if (!DRY) {
        const page = await req("/admin/categories/new/");
        const created = await req("/admin/categories/new/", categoryForm(page.text, c.name, c.slug, t));
        const m = (created.res.headers.get("location") ?? "").match(/\/admin\/categories\/(\d+)\//);
        if (!m) throw new Error(`create failed (${created.res.status}): ${alertText(created.text).slice(0, 300)}`);
        id = Number(m[1]);
      }
    }
    if (id && !DRY) await publish(id, c.slug);
  } catch (e) {
    fail(`${c.slug}: ${(e as Error).message}`);
  }
}
if (failed) {
  console.log("Stopping: fix the category steps above before moving products.");
  process.exit(1);
}

// ── 2. Products ───────────────────────────────────────────────────────────────
cats = await categoryIds();
const sw = await softwareIds();
async function bulk(action: "move" | "add_category", target: string, slugs: string[]) {
  const catId = cats.get(target);
  const ids = slugs.map((s) => [s, sw.get(s)] as const);
  for (const [s, id] of ids) if (!id) fail(`${s}: product not found`);
  const found = ids.filter((x): x is readonly [string, number] => !!x[1]);
  if (!catId) {
    if (DRY) log("plan", `${action} ${found.length} → ${target} (category created on the real run)`);
    else fail(`${target}: category not found`);
    return;
  }
  log("plan", `${action} ${found.length} → ${target}: ${found.map((x) => x[0]).join(", ")}`);
  if (DRY || !found.length) return;
  const page = await req("/admin/software/");
  const f = new URLSearchParams({
    _csrf: csrfOf(page.text),
    bulk_action: action,
    target_category: String(catId),
    confirm: "on",
  });
  for (const [, id] of found) f.append("ids", String(id));
  const r = await req("/admin/software/", f);
  const results = [...r.text.matchAll(/<li(?: class(?:="([^"]*)")?)?>\s*([^<]+?):\s*([^<]+?)\s*<\/li>/g)];
  for (const m of results) {
    if ((m[1] ?? "").includes("red")) fail(`${m[2]}: ${m[3]}`);
    else log("ok", `${m[2]}: ${m[3]}`);
  }
  if (results.length !== found.length)
    fail(`${target}: expected ${found.length} results, got ${results.length}. ${alertText(r.text).slice(0, 200)}`);
}
for (const [target, slugs] of Object.entries(plan.move)) await bulk("move", target, slugs);
for (const [target, slugs] of Object.entries(plan.add ?? {})) await bulk("add_category", target, slugs);
if (failed) {
  console.log("Stopping: fix the product moves above before retiring categories.");
  process.exit(1);
}

// ── 3. Retire the leftovers ──────────────────────────────────────────────────
for (const r of plan.retire) {
  const from = `/categories/${r.slug}/`;
  const to = `/categories/${r.redirect_to}/`;
  try {
    const id = cats.get(r.slug);
    if (id) {
      const list = await req(`/admin/software/?category=${id}`);
      const left = (list.text.match(/name="ids"/g) ?? []).length;
      if (left) throw new Error(`${left} product(s) still in it`);
      log("retire", `${r.slug} (#${id}) → ${to}`);
      if (!DRY) {
        const page = await req(`/admin/categories/${id}/`);
        const del = await req(
          `/admin/categories/${id}/`,
          new URLSearchParams({ op: "delete", version: inputValue(page.text, "version"), _csrf: csrfOf(page.text) }),
        );
        if (del.res.status !== 303) throw new Error(`delete failed: ${alertText(del.text).slice(0, 200)}`);
      }
    } else log("skip", `${r.slug}: already retired`);
    if (!DRY) {
      const page = await req("/admin/redirects/");
      const saved = await req(
        "/admin/redirects/",
        new URLSearchParams({ _csrf: csrfOf(page.text), from_path: from, to_path: to }),
      );
      if (!/Redirect saved/.test(alertText(saved.text))) throw new Error(`redirect failed: ${alertText(saved.text)}`);
      log("ok", `301 ${from} → ${to}`);
    }
  } catch (e) {
    fail(`${r.slug}: ${(e as Error).message}`);
  }
}
console.log(failed ? `${failed} problem(s).` : DRY ? "Dry run complete." : "Done.");
if (failed) process.exit(1);
