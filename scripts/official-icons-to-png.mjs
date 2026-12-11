// One-off helper for logos: opens each official website, finds its own SVG icon (link rel="icon" / mask-icon /
// apple-touch-icon) and renders it to a 256×256 PNG in a real browser, printing the PNG as base64 in the job log
// so an editor can upload it as the product's logo. Read-only: it only visits public pages.
// Input (argv[2]): lines "slug url".
import { chromium } from "playwright";
import { readFileSync } from "node:fs";

const lines = readFileSync(process.argv[2], "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
const browser = await chromium.launch();
const ctx = await browser.newContext({
  userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
});
for (const line of lines) {
  const [slug, url] = line.split(/\s+/);
  const page = await ctx.newPage();
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForTimeout(2500);
    const icons = await page.evaluate(() =>
      [...document.querySelectorAll('link[rel~="icon"], link[rel="mask-icon"], link[rel="apple-touch-icon"]')].map((l) => ({
        rel: l.getAttribute("rel"),
        href: l.href,
        type: l.getAttribute("type") ?? "",
        sizes: l.getAttribute("sizes") ?? "",
      })),
    );
    console.log(`## ${slug} icons: ${JSON.stringify(icons)}`);
    const svg = icons.find((i) => /svg/i.test(i.type) || /\.svg(\?|$)/i.test(i.href));
    if (!svg) { console.log(`## ${slug} NO_SVG`); continue; }
    const r = await ctx.request.get(svg.href);
    const body = await r.text();
    if (!r.ok() || !/<svg[\s>]/i.test(body)) { console.log(`## ${slug} SVG_FETCH_FAILED ${r.status()}`); continue; }
    const view = await ctx.newPage();
    await view.setViewportSize({ width: 256, height: 256 });
    const dataUrl = `data:image/svg+xml;base64,${Buffer.from(body).toString("base64")}`;
    await view.setContent(
      `<html><body style="margin:0;background:transparent"><img src="${dataUrl}" style="width:256px;height:256px;object-fit:contain;display:block"></body></html>`,
    );
    await view.waitForTimeout(500);
    const png = await view.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: 256, height: 256 } });
    await view.close();
    console.log(`## ${slug} SOURCE ${svg.href}`);
    console.log(`## ${slug} PNG_BASE64 ${png.toString("base64")}`);
  } catch (e) {
    console.log(`## ${slug} ERROR ${String(e?.message ?? e).split("\n")[0]}`);
  } finally {
    await page.close();
  }
}
await browser.close();
