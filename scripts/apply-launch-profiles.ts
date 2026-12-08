/**
 * Applies the editorial drafts in data/launch-profiles/*.json to imported software records through the
 * admin UI's own forms (same validation, optimistic locking, revisions and audit log as a manual edit).
 *
 *   FBA_EMAIL=you@example.com FBA_PASSWORD_FILE=/path/to/password.txt \
 *     npx tsx scripts/apply-launch-profiles.ts --base https://staging.example.com [--dry-run] [--no-submit]
 *
 * Optional: FBA_TOTP=123456 when the account has two-factor sign-in. For remote URLs behind an HTTPS proxy
 * run with NODE_USE_ENV_PROXY=1.
 *
 * Safety: a record is only touched while it is still an untouched import (status "draft" and no summary),
 * so re-running never overwrites a reviewer's edits. Prices are never set; "needs verification" stays on,
 * no checklist items are ticked, and each profile is submitted to "In review" for a human editor.
 * Alternatives are saved as draft relationships that a publisher must publish.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

interface Alt {
  slug: string;
  best_for: string;
  rationale: string;
  tradeoffs?: string;
}
interface Profile {
  slug: string;
  /** Used only when the imported record has no official URL yet (never overwrites one). */
  official_url?: string;
  tagline: string;
  summary: string;
  use_cases: string[];
  features: string[];
  platforms: string[];
  license?: string;
  is_open_source?: boolean;
  self_hosted?: boolean;
  seo_title: string;
  seo_description: string;
  alternatives: Alt[];
  verify: string[];
  conflict_note?: string;
  /**
   * Set when the profile was researched from the vendor's official pages (AI Tools stage 2): the date the pages were
   * read, and the pages that support the summary, features and pricing. Then pricing may be set too.
   */
  researched?: {
    checked_on: string;
    sources: string[];
    pricing_url?: string;
    price_model?: string;
    /** Only a price the official pricing page shows; omitted when it could not be verified. */
    price_text?: string;
    /** Facts that could not be verified from official pages, listed for the reviewer. */
    unverified?: string[];
    /**
     * Pricing details for the page's Pricing section, one line each (plan, currency, billing unit and period; free plan
     * vs free trial; subscription vs usage charges). Empty or omitted: the page says public pricing could not be verified.
     */
    pricing?: string[];
  };
}

const { values: args } = parseArgs({
  options: {
    base: { type: "string", default: "http://localhost:8787" },
    dir: { type: "string", default: "data/launch-profiles" },
    "dry-run": { type: "boolean", default: false },
    "no-submit": { type: "boolean", default: false },
    /** Comma-separated slugs whose existing (unpublished) summary may be replaced, e.g. after an editor asked for it. */
    overwrite: { type: "string" },
    only: { type: "string" },
  },
});
const BASE = (args.base ?? "").replace(/\/$/, "");
const DRAFT_DATE = "2026-12-03";

// ---------- HTTP client (cookie-aware, same-origin POSTs) ----------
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
    if (!k) continue;
    const value = v.join("=");
    if (!value || /max-age=0/i.test(c)) cookies.delete(k.trim());
    else cookies.set(k.trim(), value);
  }
  return { res, text: await res.text() };
}
const csrfOf = (html: string) => html.match(/name="csrf-token" content="([^"]+)"/)?.[1] ?? "";

// ---------- minimal HTML form readers (for the app's own, known markup) ----------
const decode = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&");
const tags = (html: string, name: string) =>
  [...html.matchAll(/<input\b[^>]*>/g)].map((m) => m[0]).filter((t) => t.includes(`name="${name}"`));
const attr = (tag: string, a: string) => {
  const m = tag.match(new RegExp(`\\b${a}="([^"]*)"`));
  return m ? decode(m[1] ?? "") : null;
};
const inputValue = (html: string, name: string) => {
  const t = tags(html, name)[0];
  return t ? (attr(t, "value") ?? "") : "";
};
const checked = (html: string, name: string) => tags(html, name).some((t) => /\bchecked\b/.test(t));
const checkedValues = (html: string, name: string) =>
  tags(html, name)
    .filter((t) => /\bchecked\b/.test(t))
    .map((t) => attr(t, "value") ?? "");
const textarea = (html: string, name: string) => {
  const m = html.match(new RegExp(`<textarea\\b[^>]*name="${name}"[^>]*>([\\s\\S]*?)</textarea>`));
  return m ? decode(m[1] ?? "").trim() : "";
};
const selected = (html: string, name: string) => {
  const m = html.match(new RegExp(`<select\\b[^>]*name="${name}"[^>]*>([\\s\\S]*?)</select>`));
  const opt = m?.[1]?.match(/<option\b[^>]*\bselected\b[^>]*>/)?.[0];
  return opt ? (attr(opt, "value") ?? "") : "";
};
const alertText = (html: string) =>
  (html.match(/role="alert"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// ---------- content builders ----------
function bodyBlocks(name: string, p: Profile) {
  const list = (xs: string[]) => xs.map((x) => `- ${x}`).join("\n");
  return JSON.stringify([
    { type: "heading", level: 2, text: `What ${name} is used for` },
    { type: "rich_text", markdown: list(p.use_cases) },
    { type: "heading", level: 2, text: "Key features" },
    { type: "rich_text", markdown: list(p.features) },
    ...(p.researched ? pricingBlocks(name, p.researched) : []),
  ]);
}
function pricingBlocks(name: string, r: NonNullable<Profile["researched"]>) {
  const when = new Date(`${r.checked_on}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const page = r.pricing_url ? `[${name}'s official pricing page](${r.pricing_url})` : `${name}'s official website`;
  const lines = r.pricing?.length
    ? [
        ...r.pricing.map((x) => `- ${x}`),
        "",
        `Checked on ${page} on ${when}. Prices change; confirm them with ${name} before you buy.`,
      ]
    : [`Public pricing could not be verified on ${page} (checked ${when}).`];
  return [
    { type: "heading", level: 2, text: "Pricing" },
    { type: "rich_text", markdown: lines.join("\n") },
  ];
}
function notes(existing: string, p: Profile) {
  if (p.researched) {
    const r = p.researched;
    const draft = [
      `[Draft ${r.checked_on}] Written by Claude (AI assistant) from the official pages listed in Sources, read on ${r.checked_on}.`,
      `Reviewer: confirm the summary, features, pricing and each alternative against those pages before approving. Checks: ${p.verify.join("; ")}.`,
      r.price_text
        ? `Pricing: "${r.price_text}" from ${r.pricing_url ?? "the official pricing page"} on ${r.checked_on}.`
        : "Pricing: no public price could be verified; price text left empty on purpose.",
      ...(r.unverified?.length ? [`Not verified: ${r.unverified.join("; ")}.`] : []),
      ...(p.conflict_note ? [`Neutrality: ${p.conflict_note}`] : []),
    ].join("\n");
    return existing ? `${existing}\n\n${draft}` : draft;
  }
  const draft = [
    `[Draft ${DRAFT_DATE}] Written by Claude (AI assistant) from general knowledge. NOT yet checked against official sources.`,
    `Before approving, verify the summary, use cases, features, platforms and each alternative against the official website. Specific checks: ${p.verify.join("; ")}.`,
    "Pricing model deliberately left as 'unknown' and no price text added; set them only from the official pricing page with a verified date.",
    ...(p.conflict_note ? [`Neutrality: ${p.conflict_note}`] : []),
  ].join("\n");
  return existing ? `${existing}\n\n${draft}` : draft;
}

// ---------- main ----------
const email = process.env["FBA_EMAIL"];
const password = process.env["FBA_PASSWORD_FILE"]
  ? readFileSync(process.env["FBA_PASSWORD_FILE"], "utf8").match(/Password:\s*(\S+)/)?.[1] ||
    readFileSync(process.env["FBA_PASSWORD_FILE"], "utf8").trim()
  : process.env["FBA_PASSWORD"];
if (!email || !password) {
  console.error("Set FBA_EMAIL and FBA_PASSWORD (or FBA_PASSWORD_FILE).");
  process.exit(1);
}

const profiles: Profile[] = readdirSync(args.dir ?? "")
  .filter((f) => f.endsWith(".json"))
  .sort()
  .flatMap((f) => JSON.parse(readFileSync(join(args.dir ?? "", f), "utf8")) as Profile[])
  .filter((p) => !args.only || args.only.split(",").includes(p.slug));

const login = await req("/admin/login/", new URLSearchParams({ email, password }));
let loc = login.res.headers.get("location") ?? "";
if (loc.startsWith("/admin/login/mfa/")) {
  const code = process.env["FBA_TOTP"];
  if (!code) throw new Error("This account uses two-factor sign-in: set FBA_TOTP to a current code.");
  const page = await req("/admin/login/mfa/");
  const r = await req("/admin/login/mfa/", new URLSearchParams({ code, _csrf: csrfOf(page.text) }));
  loc = r.res.headers.get("location") ?? "";
}
if (login.res.status !== 303 || loc.startsWith("/admin/login"))
  throw new Error(`Sign-in failed (${login.res.status}).`);
console.log(`Signed in to ${BASE}${args["dry-run"] ? " (dry run: no changes)" : ""}`);

// slug -> id from the admin list (50 per page).
const ids = new Map<string, number>();
for (let page = 1; page < 50; page++) {
  const { text } = await req(`/admin/software/?page=${page}`);
  const rows = [...text.matchAll(/href="\/admin\/software\/(\d+)\/"[\s\S]*?<span[^>]*>\/([a-z0-9-]+)\/<\/span>/g)];
  for (const m of rows) ids.set(m[2] ?? "", Number(m[1]));
  if (rows.length < 50) break;
}
const missing = [...new Set(profiles.flatMap((p) => [p.slug, ...p.alternatives.map((a) => a.slug)]))].filter(
  (s) => !ids.has(s),
);
if (missing.length) throw new Error(`Not found in admin (import the seed first): ${missing.join(", ")}`);

const summary = { drafted: 0, skipped: 0, failed: 0, alternatives: 0, submitted: 0 };
for (const p of profiles) {
  const id = ids.get(p.slug) ?? 0;
  const path = `/admin/software/${id}/`;
  try {
    const page = await req(path);
    if (page.res.status !== 200) throw new Error(`could not open the edit page (${page.res.status})`);
    const status = (page.text.split('id="wf-title"')[1] ?? "").match(/capitalize[^>]*>\s*([a-z ]+?)\s*</)?.[1] ?? "";
    const overwrite = (args.overwrite ?? "").split(",").includes(p.slug);
    if (overwrite && !["draft", "in review", "approved"].includes(status)) {
      console.log(`skip  ${p.slug}: status "${status || "unknown"}"; only unpublished records are overwritten`);
      summary.skipped++;
      continue;
    }
    if (!overwrite && textarea(page.text, "summary")) {
      console.log(`skip  ${p.slug}: already has a summary (left for the reviewer)`);
      summary.skipped++;
      continue;
    }
    const name = inputValue(page.text, "name");
    const f = new URLSearchParams();
    f.set("op", "save");
    f.set("version", inputValue(page.text, "version"));
    f.set("_csrf", csrfOf(page.text));
    f.set("name", name);
    f.set("slug", inputValue(page.text, "slug"));
    f.set("tagline", p.tagline);
    f.set("summary", p.summary);
    f.set("body_blocks", bodyBlocks(name, p));
    f.set("official_url", inputValue(page.text, "official_url") || p.official_url || "");
    f.set("pricing_url", p.researched?.pricing_url ?? inputValue(page.text, "pricing_url"));
    f.set("primary_category_id", selected(page.text, "primary_category_id"));
    for (const c of checkedValues(page.text, "category_ids")) f.append("category_ids", c);
    f.set("logo_media_id", selected(page.text, "logo_media_id"));
    const r = p.researched;
    f.set("price_model", r?.price_model ?? (selected(page.text, "price_model") || "unknown"));
    f.set("price_text", r ? (r.price_text ?? "") : inputValue(page.text, "price_text"));
    f.set("price_verified_at", r?.price_text ? r.checked_on : inputValue(page.text, "price_verified_at"));
    f.set("license", p.license ?? inputValue(page.text, "license"));
    if (p.is_open_source ?? checked(page.text, "is_open_source")) f.set("is_open_source", "on");
    if (p.self_hosted ?? checked(page.text, "self_hosted")) f.set("self_hosted", "on");
    for (const pl of p.platforms) f.append("platforms", pl);
    f.set("source_urls", r ? r.sources.join("\n") : textarea(page.text, "source_urls"));
    f.set("last_verified_at", r ? r.checked_on : inputValue(page.text, "last_verified_at"));
    f.set("needs_verification", "on");
    f.set("editorial_notes", notes(textarea(page.text, "editorial_notes"), p));
    for (const k of ["official_url", "summary_original", "pricing", "platforms", "alternatives", "media_rights"])
      if (checked(page.text, `check_${k}`)) f.set(`check_${k}`, "on");
    f.set("seo_title", p.seo_title);
    f.set("seo_description", p.seo_description);
    if (checked(page.text, "noindex")) f.set("noindex", "on");

    if (args["dry-run"]) {
      console.log(
        `plan  ${p.slug} (#${id}, ${status || "status unknown"}): profile + ${p.alternatives.length} alternatives`,
      );
      continue;
    }
    const saved = await req(path, f);
    if (saved.res.status !== 200 || !saved.text.includes("Saved.")) {
      throw new Error(`save failed (${saved.res.status}): ${alertText(saved.text).slice(0, 300)}`);
    }
    summary.drafted++;

    let rank = 1;
    for (const a of p.alternatives) {
      const csrf = csrfOf(saved.text);
      const r = await req(
        path,
        new URLSearchParams({
          op: "alt_save",
          _csrf: csrf,
          candidate_id: String(ids.get(a.slug)),
          rank: String(rank++),
          best_for: a.best_for,
          rationale: a.rationale,
          tradeoffs: a.tradeoffs ?? "",
        }),
      );
      if (r.res.status !== 200) throw new Error(`alternative ${a.slug} failed: ${alertText(r.text).slice(0, 200)}`);
      summary.alternatives++;
    }

    if (!args["no-submit"] && status !== "in review") {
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
      summary.submitted++;
    }
    console.log(`ok    ${p.slug}`);
  } catch (e) {
    summary.failed++;
    console.log(`FAIL  ${p.slug}: ${(e as Error).message}`);
  }
}
console.log(JSON.stringify(summary));
if (summary.failed) process.exit(1);
