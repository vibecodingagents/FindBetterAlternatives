/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS so the globally installed Playwright resolves */
/**
 * Accessibility scan (WCAG 2.x A/AA rules via axe-core) of public pages and the admin login on a running server.
 *   node scripts/a11y.cjs http://localhost:8787 [/extra/path/ ...]
 * Requires Playwright with Chromium (pre-installed in CI images; otherwise `npx playwright install chromium`).
 */
const { chromium } = require("playwright");
const axeSource = require("axe-core").source;

const base = process.argv[2] ?? "http://localhost:8787";
const paths = [
  "/",
  "/categories/",
  "/search/?q=test",
  "/guides/",
  "/free-alternatives/",
  "/this-does-not-exist/",
  "/admin/login/",
  ...process.argv.slice(3),
];

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ bypassCSP: true }); // our CSP correctly blocks injected scripts
  let failures = 0;
  for (const p of paths) {
    await page.goto(base + p);
    await page.addScriptTag({ content: axeSource });
    const result = await page.evaluate(() =>
      // eslint-disable-next-line no-undef
      axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } }),
    );
    const v = result.violations;
    console.log(`${v.length ? "FAIL" : "PASS"} ${p}${v.length ? "" : ` (${result.passes.length} rules passed)`}`);
    for (const x of v)
      console.log(`  - [${x.impact}] ${x.id}: ${x.help} (${x.nodes.length}) e.g. ${x.nodes[0]?.target}`);
    failures += v.length;
  }
  await browser.close();
  process.exit(failures ? 1 : 0);
})();
