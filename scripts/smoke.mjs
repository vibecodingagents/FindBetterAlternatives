#!/usr/bin/env node
// Smoke test against a running deployment: `node scripts/smoke.mjs http://localhost:8787`
// Used locally, in CI against `wrangler dev`, and later against staging/production URLs.
const base = (process.argv[2] ?? "http://localhost:8787").replace(/\/$/, "");
const expectIndexable = process.argv.includes("--production");

const checks = [
  {
    path: "/",
    status: 200,
    test: (body, res) =>
      body.includes("<h1") &&
      body.includes('rel="canonical"') &&
      res.headers.get("content-security-policy")?.includes("frame-ancestors 'none'"),
  },
  { path: "/healthz/", status: 200, test: (body) => JSON.parse(body).db === "ok" },
  {
    path: "/robots.txt",
    status: 200,
    test: (body) => (expectIndexable ? body.includes("Disallow: /admin/") : body.includes("Disallow: /\n")),
  },
  { path: "/this-page-does-not-exist/", status: 404 },
  {
    path: "/ads.txt",
    status: 200,
    test: (body, res) =>
      res.headers.get("content-type")?.startsWith("text/plain") &&
      (body === "" || /^google\.com, pub-\d{16}, DIRECT, f08c47fec0942fa0\n$/.test(body)),
  },
  { path: "/go/smoke-test-unknown-product/", status: 404 },
  { path: "/sitemap.xml", status: 200, test: (body) => body.includes("<urlset") },
];

let failed = 0;
for (const c of checks) {
  try {
    const res = await fetch(base + c.path, { redirect: "manual" });
    const body = await res.text();
    const ok = res.status === c.status && (!c.test || c.test(body, res));
    console.log(`${ok ? "PASS" : "FAIL"} ${c.path} -> ${res.status}`);
    if (!ok) failed++;
  } catch (err) {
    console.log(`FAIL ${c.path} -> ${err instanceof Error ? err.message : String(err)}`);
    failed++;
  }
}
console.log(failed ? `${failed} check(s) failed` : "All smoke checks passed");
process.exit(failed ? 1 : 0);
