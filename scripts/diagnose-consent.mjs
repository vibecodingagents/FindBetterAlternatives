// Read-only browser check of the cookie banner on a live site (used by .github/workflows/diagnose-production.yml).
// Opens the homepage like a first-time visitor, clicks Accept, and reports what the browser saw.
import { chromium } from "playwright";
const site = process.argv[2];
await (async () => {
  const browser = await chromium.launch();
  for (const device of [
    { name: "desktop", viewport: { width: 1280, height: 800 } },
    { name: "phone", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  ]) {
    const ctx = await browser.newContext(device);
    const page = await ctx.newPage();
    const log = [];
    page.on(
      "console",
      (m) => (m.type() === "error" || m.type() === "warning") && log.push(`console ${m.type()}: ${m.text()}`),
    );
    page.on("pageerror", (e) => log.push(`page error: ${e.message}`));
    page.on("requestfailed", (r) => log.push(`request failed: ${r.url().slice(0, 120)} ${r.failure()?.errorText}`));
    const ga = [];
    page.on(
      "request",
      (r) =>
        /google-analytics\.com\/g\/collect|analytics\.google\.com\/g\/collect/.test(r.url()) &&
        ga.push(r.url().slice(0, 90)),
    );
    await page.goto(`${site}/`, { waitUntil: "networkidle" });
    const banner = page.locator('section[aria-label="Cookie consent"]');
    console.log(`[${device.name}] banner visible before: ${await banner.isVisible()}`);
    const accept = banner.getByRole("button", { name: "Accept" });
    const box = await accept.boundingBox();
    console.log(`[${device.name}] Accept button box: ${JSON.stringify(box)}`);
    // What element is actually on top of the button's centre (something covering it would swallow the click)?
    if (box) {
      const top = await page.evaluate(
        ([x, y]) => {
          const el = document.elementFromPoint(x, y);
          return el
            ? `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}.${String(el.className).slice(0, 60)} "${(el.textContent || "").trim().slice(0, 30)}"`
            : null;
        },
        [box.x + box.width / 2, box.y + box.height / 2],
      );
      console.log(`[${device.name}] element at the button centre: ${top}`);
    }
    try {
      await Promise.all([page.waitForNavigation({ timeout: 15000 }), accept.click({ timeout: 10000 })]);
    } catch (e) {
      console.log(`[${device.name}] click/navigation problem: ${e.message.split("\n")[0]}`);
    }
    await page.waitForLoadState("networkidle").catch(() => {});
    await page.waitForTimeout(3000);
    const cookies = (await ctx.cookies()).map((c) => `${c.name}=${c.value}`);
    console.log(`[${device.name}] url after: ${page.url()}`);
    console.log(`[${device.name}] cookies after: ${cookies.join("; ")}`);
    console.log(`[${device.name}] banner visible after: ${await banner.isVisible().catch(() => "n/a")}`);
    console.log(`[${device.name}] GA hits: ${ga.length} ${ga[0] ?? ""}`);
    await page.reload({ waitUntil: "networkidle" });
    console.log(`[${device.name}] banner visible after reload: ${await banner.isVisible()}`);
    for (const l of log.slice(0, 25)) console.log(`[${device.name}] ${l}`);
    await ctx.close();
  }
  await browser.close();
})();
