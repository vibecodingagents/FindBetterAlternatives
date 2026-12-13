// Looks for an affiliate, referral or partner program on each product's official website. Read-only: it only
// visits public pages and never signs up, submits a form or logs in.
// Input: a JSON array of products [{slug, name, status_main, status_staging, type, official_url}] (argv[2]).
// Output: out/affiliate-programs.json (one result per product), uploaded as a workflow artifact.
//
// Method per product:
//   1. Open the official website and collect links whose text or address mentions an affiliate, referral,
//      partner, ambassador or reseller program.
//   2. If none is linked, try a few common addresses on the same site (/affiliates, /affiliate, /partners, ...).
//   3. Open up to three candidate pages, keep the ones that really describe a program, and record the page,
//      a sign-up link on it, and any sentence that states a commission (percentages or amounts) verbatim.
import { chromium } from "playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const products = JSON.parse(readFileSync(process.argv[2], "utf8"));
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 8);

const LINK_RE =
  /affiliat|referral|refer-a-friend|refer a friend|\brefer\b|partner|ambassador|reseller|creator program|creators program|influencer/i;
const COMMON_PATHS = ["/affiliates", "/affiliate", "/affiliate-program", "/partners", "/partner-program", "/referral"];
// Third-party platforms that host companies' official affiliate programs.
const PLATFORMS =
  /partnerstack\.com|impact\.com|impactradius|firstpromoter\.com|rewardful\.com|getrewardful|tolt\.(io|com)|shareasale\.com|cj\.com|awin\.com|partnerize|tapfiliate|refersion|dub\.co|affiliatly|post-affiliate|cellxpert|everflow|linkmink|promotekit|reditus|leaddyno|getreditus/i;
const PROGRAM_TYPES = [
  [
    "Affiliate",
    /affiliate program|affiliate partner|become an affiliate|join (our|the) affiliate|affiliates? (program|programme)|earn (a )?commission|commission on (every|each)|recurring commission/i,
  ],
  [
    "Referral",
    /referral program|refer (a friend|friends|your friends)|referral (reward|credit|bonus)|give .{0,20} get /i,
  ],
  ["Ambassador / creator", /ambassador program|creator program|creators program|influencer program/i],
  [
    "Partner / reseller",
    /partner program|partner programme|become a partner|reseller program|solution partner|agency partner|technology partner|partner network/i,
  ],
];
const SIGNUP_RE = /\b(apply|join|sign ?up|register|become|get started|enroll|enrol)\b/i;
const COMMISSION_RE = /(\d{1,3}(\.\d+)?\s?%|[$€£]\s?\d[\d,.]*|\d[\d,.]*\s?(USD|EUR|GBP)|up to \d)/i;
const COMMISSION_CONTEXT =
  /commission|earn|payout|per (sale|referral|sign ?up|customer|lead)|recurring|revenue share|bounty|reward|credit/i;

const sameSite = (a, b) => {
  try {
    const ha = new URL(a).hostname
      .replace(/^www\./, "")
      .split(".")
      .slice(-2)
      .join(".");
    const hb = new URL(b).hostname
      .replace(/^www\./, "")
      .split(".")
      .slice(-2)
      .join(".");
    return ha === hb;
  } catch {
    return false;
  }
};

function classify(text) {
  return PROGRAM_TYPES.filter(([, re]) => re.test(text)).map(([t]) => t);
}

function commissionSentences(text) {
  const out = [];
  for (const raw of text.split(/(?<=[.!?])\s+|\n+/)) {
    const s = raw.replace(/\s+/g, " ").trim();
    if (s.length < 8 || s.length > 300) continue;
    if (COMMISSION_RE.test(s) && COMMISSION_CONTEXT.test(s) && !/discount|off your first|coupon|free trial/i.test(s)) {
      if (!out.includes(s)) out.push(s);
    }
    if (out.length >= 3) break;
  }
  return out;
}

async function readPage(context, url) {
  const page = await context.newPage();
  try {
    const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 25000 });
    await page.waitForTimeout(1800);
    const info = await page.evaluate(() => ({
      title: document.title,
      text: (document.body?.innerText ?? "").slice(0, 60000),
      links: [...document.querySelectorAll("a[href]")].map((a) => ({
        href: a.href,
        text: (a.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 120),
      })),
    }));
    return { status: res?.status() ?? null, finalUrl: page.url(), ...info };
  } catch (e) {
    return { error: String(e?.message ?? e).split("\n")[0] };
  } finally {
    await page.close().catch(() => {});
  }
}

const blocked = (p) =>
  p.error ||
  (p.status && p.status >= 400) ||
  /just a moment|attention required|access denied|verify you are human|security checkpoint|captcha/i.test(
    `${p.title ?? ""} ${(p.text ?? "").slice(0, 400)}`,
  );

async function check(context, prod) {
  const r = { slug: prod.slug, homepage: prod.official_url, candidates: [], programs: [] };
  if (!prod.official_url) {
    r.result = "couldn't check";
    r.note = "No official website recorded";
    return r;
  }
  const home = await readPage(context, prod.official_url);
  if (blocked(home)) {
    r.result = "couldn't check";
    r.note = home.error
      ? `Website did not load (${home.error.slice(0, 80)})`
      : `Website blocked automated reading (HTTP ${home.status ?? "?"})`;
    return r;
  }
  r.homeFinal = home.finalUrl;
  // 1. Program links on the official site (or on a known affiliate platform).
  const scored = [];
  for (const l of home.links) {
    if (!/^https?:/.test(l.href)) continue;
    const hay = `${l.text} ${l.href}`;
    if (!LINK_RE.test(hay)) continue;
    if (!sameSite(l.href, home.finalUrl) && !PLATFORMS.test(l.href)) continue;
    if (/partner(s)?\/(login|portal)|\/login|signin|careers|jobs|privacy|terms|\/blog\//i.test(l.href)) continue;
    const score = /affiliat/i.test(hay) ? 3 : /referr|refer/i.test(hay) ? 2 : 1;
    scored.push({ ...l, score });
  }
  scored.sort((a, b) => b.score - a.score);
  const seen = new Set();
  for (const l of scored) {
    const u = l.href.split("#")[0];
    if (seen.has(u)) continue;
    seen.add(u);
    r.candidates.push(u);
    if (r.candidates.length >= 3) break;
  }
  // 2. Common addresses, only when nothing is linked.
  if (!r.candidates.length) {
    const origin = new URL(home.finalUrl).origin;
    for (const p of COMMON_PATHS) r.candidates.push(origin + p);
  }
  // 3. Read candidates and keep the ones that describe a program.
  let tried = 0;
  for (const url of r.candidates) {
    if (tried >= 4 || r.programs.length >= 2) break;
    tried++;
    const pg = await readPage(context, url);
    if (pg.error || !pg.status || pg.status >= 400) continue;
    if (pg.finalUrl.replace(/\/$/, "") === home.finalUrl.replace(/\/$/, "")) continue; // redirected to homepage
    const types = classify(`${pg.title}\n${pg.text}`);
    if (!types.length) continue;
    const signup =
      pg.links.find((l) => PLATFORMS.test(l.href) && SIGNUP_RE.test(l.text))?.href ??
      pg.links.find(
        (l) =>
          SIGNUP_RE.test(l.text) &&
          /affiliat|partner|referr|ambassador|creator|apply|join/i.test(`${l.text} ${l.href}`) &&
          (sameSite(l.href, pg.finalUrl) || PLATFORMS.test(l.href)),
      )?.href ??
      null;
    r.programs.push({
      url: pg.finalUrl,
      title: pg.title,
      types,
      signup,
      commission: commissionSentences(pg.text),
    });
  }
  if (r.programs.length) {
    r.result = "yes";
  } else {
    r.result = "no";
    r.note = scored.length
      ? "Links found but none described a program"
      : "No affiliate, referral or partner program linked on the official website";
  }
  return r;
}

const browser = await chromium.launch();
const results = new Array(products.length);
let next = 0;
async function worker() {
  const context = await browser.newContext({
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
    locale: "en-US",
    viewport: { width: 1280, height: 900 },
  });
  // Don't load images, media or fonts: faster, and nothing is needed from them.
  await context.route("**/*", (route) =>
    ["image", "media", "font"].includes(route.request().resourceType()) ? route.abort() : route.continue(),
  );
  while (next < products.length) {
    const i = next++;
    const prod = products[i];
    let r;
    try {
      r = await check(context, prod);
    } catch (e) {
      r = { slug: prod.slug, result: "couldn't check", note: String(e?.message ?? e).split("\n")[0] };
    }
    results[i] = { ...prod, ...r };
    console.log(
      `${i + 1}/${products.length} ${prod.slug}: ${r.result}${r.programs?.length ? ` (${r.programs.map((p) => p.url).join(", ")})` : r.note ? ` (${r.note})` : ""}`,
    );
  }
  await context.close();
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));
await browser.close();

mkdirSync("out", { recursive: true });
writeFileSync("out/affiliate-programs.json", JSON.stringify(results, null, 1));
const tally = results.reduce((t, r) => ((t[r.result] = (t[r.result] ?? 0) + 1), t), {});
console.log(JSON.stringify(tally));
