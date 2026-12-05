import { describe, expect, it } from "vitest";
import {
  findLogo,
  isFetchableUrl,
  parseHead,
  parseManifest,
  pngFromIco,
  rankCandidates,
  type Fetcher,
} from "~/lib/content/logo-fetch";
import { isSharedCompanyUrl, normalizeDomain } from "~/lib/validation";
import { pngOf } from "../helpers/images";

function icoWith(png: Uint8Array, px: number): Uint8Array {
  const b = new Uint8Array(6 + 16 + png.length);
  b.set([0, 0, 1, 0, 1, 0]);
  const v = new DataView(b.buffer);
  b[6] = px >= 256 ? 0 : px;
  b[7] = px >= 256 ? 0 : px;
  v.setUint32(6 + 8, png.length, true);
  v.setUint32(6 + 12, 22, true);
  b.set(png, 22);
  return b;
}

function site(pages: Record<string, { body: string | Uint8Array; status?: number; url?: string }>): Fetcher {
  return async (url) => {
    const p = pages[url];
    if (!p) return new Response("missing", { status: 404 });
    const res = new Response(p.body as BodyInit, { status: p.status ?? 200 });
    Object.defineProperty(res, "url", { value: p.url ?? url });
    return res;
  };
}

describe("logo fetch: URL safety", () => {
  it("accepts public http(s) hosts only", () => {
    expect(isFetchableUrl("https://www.blender.org/")).toBe("https://www.blender.org/");
    for (const bad of [
      "http://127.0.0.1/",
      "https://10.0.0.5/x.png",
      "http://[::1]/",
      "https://printer.local/",
      "https://example.com:8080/",
      "javascript:alert(1)",
      "ftp://example.com/",
      "https://user:pw@example.com/",
    ])
      expect(isFetchableUrl(bad)).toBeNull();
  });
});

describe("logo fetch: parsing", () => {
  it("reads icon links and the manifest from the head, skipping SVG and mask icons", () => {
    const html = `<html><head>
      <link rel="icon" href="/favicon-32.png" sizes="32x32">
      <link rel='apple-touch-icon' href='/apple.png'>
      <link rel="icon" type="image/svg+xml" href="/icon.svg">
      <link rel="mask-icon" href="/mask.png">
      <link rel="manifest" href="/site.webmanifest">
      <link rel="icon" href="https://cdn.example.com/i.png?a=1&amp;b=2" sizes="192x192">
      </head><body><link rel="icon" href="/late.png"></body></html>`;
    const { icons, manifest } = parseHead(html, "https://example.com/en/");
    expect(manifest).toBe("https://example.com/site.webmanifest");
    expect(icons.map((i) => [i.url, i.size])).toEqual([
      ["https://example.com/favicon-32.png", 32],
      ["https://example.com/apple.png", 180],
      ["https://cdn.example.com/i.png?a=1&b=2", 192],
    ]);
  });

  it("reads manifest icons relative to the manifest URL", () => {
    const icons = parseManifest(
      { icons: [{ src: "icons/512.png", sizes: "512x512" }, { src: "a.svg", sizes: "any" }, { src: 5 }] },
      "https://example.com/static/manifest.json",
    );
    expect(icons).toEqual([{ url: "https://example.com/static/icons/512.png", size: 512, source: "manifest" }]);
    expect(parseManifest(null, "https://example.com/m.json")).toEqual([]);
  });

  it("ranks largest first, adds default locations, drops duplicates and private URLs", () => {
    const ranked = rankCandidates(
      [
        { url: "https://example.com/a.png", size: 32, source: "icon" },
        { url: "https://example.com/b.png", size: 512, source: "manifest" },
        { url: "http://192.168.1.1/x.png", size: 1024, source: "icon" },
        { url: "https://example.com/apple-touch-icon.png", size: 180, source: "icon" },
      ],
      "https://example.com",
    );
    expect(ranked.map((c) => c.url)).toEqual([
      "https://example.com/b.png",
      "https://example.com/apple-touch-icon.png",
      "https://example.com/a.png",
      "https://example.com/favicon.png",
      "https://example.com/favicon.ico",
    ]);
  });

  it("extracts the PNG embedded in an ICO file", () => {
    const png = pngOf(128);
    expect(pngFromIco(icoWith(png, 128))).toEqual(png);
    expect(pngFromIco(pngOf(64))).toBeNull();
  });
});

describe("logo fetch: findLogo", () => {
  it("picks the largest usable icon from the page and manifest", async () => {
    const f = site({
      "https://acme.test/": {
        body: '<head><link rel="icon" href="/fav.png" sizes="16x16"><link rel="manifest" href="/m.json"></head>',
      },
      "https://acme.test/m.json": { body: JSON.stringify({ icons: [{ src: "/icon-512.png", sizes: "512x512" }] }) },
      "https://acme.test/icon-512.png": { body: pngOf(512) },
      "https://acme.test/fav.png": { body: pngOf(16) },
    });
    const r = await findLogo("https://acme.test/", f);
    expect(r).toMatchObject({ ext: "png", src: "https://acme.test/icon-512.png", px: 512 });
  });

  it("falls back to favicon.ico with an embedded PNG, and refuses tiny or non-image files", async () => {
    const ico = await findLogo(
      "https://ico.test/",
      site({
        "https://ico.test/": { body: "<head></head>" },
        "https://ico.test/favicon.ico": { body: icoWith(pngOf(256), 256) },
      }),
    );
    expect(ico).toMatchObject({ src: "https://ico.test/favicon.ico", px: 256 });

    const tiny = await findLogo(
      "https://tiny.test/",
      site({ "https://tiny.test/": { body: "<head></head>" }, "https://tiny.test/favicon.ico": { body: pngOf(32) } }),
    );
    expect(tiny).toEqual({ error: expect.stringContaining("small icon") });

    const svg = await findLogo(
      "https://svg.test/",
      site({
        "https://svg.test/": { body: '<head><link rel="icon" href="/x.png"></head>' },
        "https://svg.test/x.png": { body: "<svg xmlns='http://www.w3.org/2000/svg'><script>1</script></svg>" },
      }),
    );
    expect(svg).toEqual({ error: expect.stringContaining("No usable") });

    expect(await findLogo("https://down.test/", site({}))).toEqual({
      error: expect.stringContaining("did not respond"),
    });
    expect(await findLogo("http://127.0.0.1/", site({}))).toEqual({
      error: expect.stringContaining("cannot be fetched"),
    });
  });

  it("accepts a 48px icon only when nothing of 64px or more exists", async () => {
    const r = await findLogo(
      "https://mid.test/",
      site({
        "https://mid.test/": { body: '<head><link rel="icon" href="/a.png" sizes="48x48"></head>' },
        "https://mid.test/a.png": { body: pngOf(48) },
      }),
    );
    expect(r).toMatchObject({ src: "https://mid.test/a.png", px: 48 });
  });

  it("leaves products on shared company websites for a manual upload", async () => {
    for (const url of [
      "https://www.adobe.com/products/premiere.html",
      "https://developer.apple.com/xcode/",
      "https://www.atlassian.com/software/jira",
      "https://visualstudio.microsoft.com/",
    ])
      expect(await findLogo(url, site({}))).toEqual({ error: expect.stringContaining("shared company website") });
    expect(isSharedCompanyUrl("https://aws.amazon.com/")).toBe(false);
    expect(isSharedCompanyUrl("https://www.blender.org/")).toBe(false);
  });

  it("does not follow a redirect to a private address", async () => {
    const r = await findLogo(
      "https://redir.test/",
      site({ "https://redir.test/": { body: "<head></head>", url: "http://10.0.0.1/" } }),
    );
    expect(r).toEqual({ error: expect.stringContaining("did not respond") });
  });
});

describe("multi-product hosts", () => {
  it("keeps products on shared domains apart", () => {
    expect(normalizeDomain("https://github.com/features/copilot")).toBe("github.com/features/copilot");
    expect(normalizeDomain("https://github.com/")).toBe("github.com");
    expect(normalizeDomain("https://www.figma.com/figjam/")).toBe("figma.com/figjam");
    expect(normalizeDomain("https://proton.me/pass")).toBe("proton.me/pass");
    expect(normalizeDomain("https://www.freshworks.com/freshdesk/")).toBe("freshworks.com/freshdesk");
  });
});
