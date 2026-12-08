// Reads vendors' official pages in a real browser so editors can fact-check draft profiles before publishing.
// Read-only: it only visits public pages. Input: diagnostics/official-pages.txt, one product per line:
//   slug <space> url [more urls...]      (lines starting with # are ignored)
// A url may end in "|click=Label" to click a tab or toggle with that visible text before reading (e.g. a pricing tab).
// Output: out/official-pages.json and out/official-pages.md (uploaded as a workflow artifact).
import { chromium } from "playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const MAX_TEXT = 20000;
const STORE =
  /apps\.apple\.com|play\.google\.com|chromewebstore\.google\.com|chrome\.google\.com\/webstore|microsoft\.com\/store|apps\.microsoft\.com|addons\.mozilla\.org|marketplace\.visualstudio\.com/;

const lines = readFileSync(process.argv[2] ?? "diagnostics/official-pages.txt", "utf8")
  .split("\n")
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith("#"));

const browser = await chromium.launch();
const context = await browser.newContext({
  userAgent:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  locale: "en-US",
  viewport: { width: 1280, height: 900 },
});

const results = [];
for (const line of lines) {
  const [slug, ...urls] = line.split(/\s+/);
  for (const spec of urls) {
    const [url, clickSpec] = spec.split("|click=");
    const page = await context.newPage();
    const r = { slug, url: spec };
    try {
      const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.waitForTimeout(2500);
      // Scroll through the page so lazily loaded sections (often the price cards) render, then let them settle.
      for (let y = 0; y < 12; y++) {
        await page.mouse.wheel(0, 1200);
        await page.waitForTimeout(300);
      }
      if (clickSpec) {
        const label = decodeURIComponent(clickSpec);
        await page
          .getByText(label, { exact: true })
          .first()
          .click({ timeout: 5000 })
          .catch(() => {});
      }
      await page.waitForTimeout(2500);
      r.status = res?.status() ?? null;
      r.finalUrl = page.url();
      r.title = await page.title();
      const info = await page.evaluate(() => ({
        description: document.querySelector('meta[name="description"]')?.getAttribute("content") ?? "",
        headings: [...document.querySelectorAll("h1,h2,h3")]
          .map((h) => h.textContent?.replace(/\s+/g, " ").trim() ?? "")
          .filter(Boolean)
          .slice(0, 40),
        links: [...document.querySelectorAll("a[href]")].map((a) => a.href),
        text: document.body?.innerText ?? "",
      }));
      r.description = info.description;
      r.headings = info.headings;
      r.storeLinks = [...new Set(info.links.filter((h) => STORE.test(h)))].slice(0, 12);
      // Pricing / plans / docs links on the page, to find the official pricing page and feature documentation.
      r.pricingLinks = [...new Set(info.links.filter((h) => /pric|plans?\b|billing|subscribe/i.test(h)))].slice(0, 12);
      r.docLinks = [
        ...new Set(info.links.filter((h) => /docs?\.|\/docs?\b|help\.|support\.|\/features?\b|\/product/i.test(h))),
      ].slice(0, 12);
      r.text = info.text.replace(/\n{2,}/g, "\n").slice(0, MAX_TEXT);
    } catch (e) {
      r.error = String(e?.message ?? e).split("\n")[0];
    }
    await page.close();
    results.push(r);
    console.log(`${slug} ${url} -> ${r.error ?? `${r.status} ${r.title}`}`);
  }
}
await browser.close();

mkdirSync("out", { recursive: true });
writeFileSync("out/official-pages.json", JSON.stringify(results, null, 1));
writeFileSync(
  "out/official-pages.md",
  results
    .map(
      (r) =>
        `## ${r.slug} — ${r.url}\n` +
        (r.error
          ? `ERROR: ${r.error}\n`
          : `status ${r.status} · final ${r.finalUrl}\ntitle: ${r.title}\ndescription: ${r.description}\n` +
            `store links: ${r.storeLinks.join(" ") || "none"}\npricing links: ${r.pricingLinks.join(" ") || "none"}\n` +
            `doc links: ${r.docLinks.join(" ") || "none"}\nheadings: ${r.headings.join(" | ")}\n\n${r.text}\n`),
    )
    .join("\n\n"),
);
