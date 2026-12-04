/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS so the globally installed Playwright resolves */
/**
 * Renders the social share images (Open Graph / X cards) into public/og/ as 1200×630 JPEGs.
 *
 *   node scripts/share-images/render.cjs
 *
 * Needs Playwright with Chromium and the Inter font installed. The cards are plain HTML and CSS: brand colours, the
 * site mark and a headline per section. They never show third-party product logos or screenshots. Re-run after
 * changing the copy below, and commit the images. Each file name carries a version, so bump CARD_VERSION (and
 * SHARE_IMAGE_VERSION in src/lib/share-image.ts) when a redesign should replace copies that platforms cached.
 */
const { chromium } = require("playwright");
const { mkdirSync } = require("node:fs");
const { join } = require("node:path");

const CARD_VERSION = 1;
const OUT = join(__dirname, "..", "..", "public", "og");

/** Must match the ShareImageKind values in src/lib/share-image.ts. */
const CARDS = [
  {
    kind: "default",
    eyebrow: "Software alternatives and comparisons",
    headline: "Find better software alternatives",
    sub: "Reviewed options for the tools you use, and what each one is best for.",
  },
  {
    kind: "alternatives",
    eyebrow: "Alternatives",
    headline: "Alternatives worth switching to",
    sub: "What each option is best for and what you give up, with official sources.",
  },
  {
    kind: "compare",
    eyebrow: "Comparisons",
    headline: "Compare software side by side",
    sub: "The differences that matter, checked against official sources.",
  },
  {
    kind: "categories",
    eyebrow: "Categories",
    headline: "Software by category",
    sub: "Reviewed tools grouped by the job, with free and open-source filters.",
  },
];

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const html = (c) => `<!doctype html>
<html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; }
  body { width: 1200px; height: 630px; font-family: Inter, sans-serif; color: #fff; overflow: hidden;
    background: radial-gradient(circle at 85% 15%, #14b8a6 0, transparent 45%), linear-gradient(135deg, #0f766e 0%, #134e4a 100%); }
  .wrap { position: absolute; inset: 0; padding: 64px 72px; display: flex; flex-direction: column; }
  .brand { display: flex; align-items: center; gap: 16px; font-size: 30px; font-weight: 600; letter-spacing: -0.01em; }
  .brand b { color: #99f6e4; font-weight: 600; }
  .eyebrow { margin-top: 72px; font-size: 24px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em; color: #99f6e4; }
  h1 { margin-top: 16px; max-width: 640px; font-family: "Inter Display", Inter, sans-serif; font-size: 68px; line-height: 1.05; font-weight: 800; letter-spacing: -0.02em; }
  p.sub { margin-top: 24px; max-width: 600px; font-size: 27px; line-height: 1.4; color: #ccfbf1; }
  .foot { margin-top: auto; display: flex; gap: 28px; font-size: 21px; font-weight: 500; color: #ccfbf1; }
  .foot span::before { content: "✓"; margin-right: 8px; color: #5eead4; font-weight: 700; }
  /* Abstract "swap" illustration: generic cards only, no product names or logos. */
  .art { position: absolute; right: 72px; top: 150px; width: 380px; height: 330px; }
  .card { position: absolute; width: 300px; height: 150px; border-radius: 20px; background: rgba(255,255,255,0.12);
    border: 2px solid rgba(255,255,255,0.25); padding: 24px; }
  .card.a { left: 0; top: 0; }
  .card.b { right: 0; bottom: 0; background: #fff; border-color: #fff; box-shadow: 0 24px 48px rgba(4,47,46,0.35); }
  .dot { width: 44px; height: 44px; border-radius: 12px; background: rgba(255,255,255,0.35); }
  .card.b .dot { background: #0f766e; }
  .line { height: 12px; border-radius: 6px; background: rgba(255,255,255,0.35); margin-top: 16px; }
  .card.b .line { background: #ccfbf1; }
  .line.s { width: 55%; } .line.m { width: 80%; }
  .arrow { position: absolute; left: 150px; top: 140px; width: 64px; height: 64px; border-radius: 50%; background: #5eead4;
    display: flex; align-items: center; justify-content: center; box-shadow: 0 8px 20px rgba(4,47,46,0.3); }
</style></head><body>
  <div class="art" aria-hidden="true">
    <div class="card a"><div class="dot"></div><div class="line m"></div><div class="line s"></div></div>
    <div class="card b"><div class="dot"></div><div class="line m"></div><div class="line s"></div></div>
    <div class="arrow"><svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#134e4a" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7h11l-3-3M17 17H6l3 3"/></svg></div>
  </div>
  <div class="wrap">
    <div class="brand">
      <svg width="48" height="48" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#fff"/><path d="M9 22 16 9l7 13M12 17h8" stroke="#0f766e" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>
      <span>Find<b>Better</b>Alternatives</span>
    </div>
    <div class="eyebrow">${esc(c.eyebrow)}</div>
    <h1>${esc(c.headline)}</h1>
    <p class="sub">${esc(c.sub)}</p>
    <div class="foot"><span>Checked against official sources</span><span>No paid rankings</span><span>Sponsors always labeled</span></div>
  </div>
</body></html>`;

(async () => {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  for (const c of CARDS) {
    await page.setContent(html(c), { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    // Fail loudly rather than ship a card whose text overflows its box.
    const overflow = await page.evaluate(() => {
      const wrap = document.querySelector(".wrap");
      const foot = document.querySelector(".foot");
      const sub = document.querySelector("p.sub");
      return (
        wrap.scrollHeight > wrap.clientHeight ||
        sub.getBoundingClientRect().bottom > foot.getBoundingClientRect().top - 16
      );
    });
    if (overflow) throw new Error(`Text does not fit on the "${c.kind}" card; shorten its copy.`);
    const file = join(OUT, `${c.kind}-v${CARD_VERSION}.jpg`);
    await page.screenshot({ path: file, type: "jpeg", quality: 88 });
    console.log("wrote", file);
  }
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
