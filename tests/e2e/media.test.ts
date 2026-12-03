import { describe, expect, it } from "vitest";
import { BASE, Client } from "./client";
import { admin, create, versionOf } from "./flows";

const PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="),
  (c) => c.charCodeAt(0),
);

async function upload(c: Client, bytes: Uint8Array, name: string) {
  const form = new FormData();
  form.set("_csrf", await c.csrf("/admin/media/"));
  form.set("op", "upload");
  form.set("alt_text", "Test image");
  form.set("rights_note", "Created by the test suite");
  form.set("file", new File([bytes.slice()], name, { type: "image/png" }));
  const headers = new Headers({ origin: BASE, cookie: [...c.cookies].map(([k, v]) => `${k}=${v}`).join("; ") });
  const res = await fetch(`${BASE}/admin/media/`, { method: "POST", body: form, headers });
  return { res, text: await res.text() };
}

describe("media over HTTP", () => {
  it("uploads an image and serves it with a sniffed type, nosniff and long cache", async () => {
    const c = new Client();
    await c.login();
    const { res, text } = await upload(c, PNG, "pixel.png");
    expect(res.status).toBe(200);
    const key = text.match(/\/media\/(\d{4}\/\d{2}\/[A-Za-z0-9_-]+\.png)/)?.[1];
    expect(key).toBeTruthy();
    const img = await fetch(`${BASE}/media/${key}`);
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toBe("image/png");
    expect(img.headers.get("x-content-type-options")).toBe("nosniff");
    expect(img.headers.get("cache-control")).toContain("immutable");
    expect(new Uint8Array(await img.arrayBuffer())).toEqual(PNG);
  });

  it("rejects an HTML file disguised as a PNG", async () => {
    const c = new Client();
    await c.login();
    const { res } = await upload(c, new TextEncoder().encode("<html><script>alert(1)</script></html>"), "evil.png");
    expect(res.status).toBe(422);
    expect((await fetch(`${BASE}/media/2026/01/doesnotexist.png`)).status).toBe(404);
  });

  it("uploads a logo from the software edit page and attaches it", async () => {
    const c = await admin();
    const run = Date.now().toString(36);
    const edit = await create(c, "/admin/software/new/", {
      name: `E2E Logo App ${run}`,
      slug: `e2e-logo-${run}`,
      body_blocks: "[]",
    });
    const page = await c.req(edit);
    expect(page.text).toContain("Upload and attach");
    const form = new FormData();
    form.set("_csrf", await c.csrf(edit));
    form.set("op", "logo_upload");
    form.set("version", versionOf(page.text));
    form.set("alt_text", "E2E logo");
    form.set("rights_note", "Created by the test suite");
    form.set("file", new File([PNG.slice()], "logo.png", { type: "image/png" }));
    const headers = new Headers({ origin: BASE, cookie: [...c.cookies].map(([k, v]) => `${k}=${v}`).join("; ") });
    const res = await fetch(`${BASE}${edit}`, { method: "POST", body: form, headers });
    const text = await res.text();
    expect(res.status, text.match(/role="alert"[^]*?<\/div>/)?.[0]).toBe(200);
    expect(text).toContain("Logo uploaded and attached");
    expect(text).toMatch(/<option value="\d+" selected[^>]*>[^<]*logo\.png/);
    const key = text.match(/src="\/media\/(\d{4}\/\d{2}\/[A-Za-z0-9_-]+\.png)"/)?.[1];
    expect((await fetch(`${BASE}/media/${key}`)).status).toBe(200);
  });
});
