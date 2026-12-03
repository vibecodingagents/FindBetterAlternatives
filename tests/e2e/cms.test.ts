import { describe, expect, it } from "vitest";
import { Client } from "./client";

/** Full editorial path over HTTP: create → submit → approve → publish → visible; drafts stay private. */
const run = Date.now().toString(36);
const versionOf = (html: string) => html.match(/name="version" value="(\d+)"/)?.[1] ?? "";

async function admin() {
  const c = new Client();
  await c.login();
  return c;
}

async function create(c: Client, path: string, form: Record<string, string>): Promise<string> {
  const { res, text } = await c.req(path, { method: "POST", form: { ...form, _csrf: await c.csrf() } });
  expect(res.status, text.slice(0, 500)).toBe(303);
  return res.headers.get("location")?.replace(/\?.*$/, "") ?? "";
}

async function workflow(c: Client, editPath: string, action: string) {
  const page = await c.req(editPath);
  const { res, text } = await c.req(editPath, {
    method: "POST",
    form: { op: "workflow", action, version: versionOf(page.text), _csrf: await c.csrf() },
  });
  expect(res.status, text.match(/role="alert"[^]*?<\/div>/)?.[0]).toBe(200);
  return text;
}

describe("CMS publishing over HTTP", () => {
  it("publishes a category, software and a CMS page, and keeps drafts private", async () => {
    const c = await admin();
    const catSlug = `e2e-cat-${run}`;
    const catEdit = await create(c, "/admin/categories/new/", {
      name: `E2E Category ${run}`,
      slug: catSlug,
      description: "Category created by the end-to-end test.",
      intro_blocks: "[]",
    });
    expect(catEdit).toMatch(/^\/admin\/categories\/\d+\/$/);
    const catId = catEdit.match(/(\d+)\/$/)?.[1] ?? "";
    for (const a of ["submit", "approve", "publish"]) await workflow(c, catEdit, a);

    const swSlug = `e2e-app-${run}`;
    const swForm = {
      name: `E2E App ${run}`,
      slug: swSlug,
      tagline: "An application created by the end-to-end test.",
      summary:
        "E2E App is a fictional product used only by automated tests. This summary is long enough to pass readiness.",
      official_url: `https://${swSlug}.example.com/`,
      primary_category_id: catId,
      category_ids: catId,
      price_model: "freemium",
      platforms: "web",
      source_urls: `https://${swSlug}.example.com/`,
      last_verified_at: "2026-12-01",
      body_blocks: "[]",
      check_official_url: "on",
      check_summary_original: "on",
      check_pricing: "on",
      check_platforms: "on",
      check_alternatives: "on",
      check_media_rights: "on",
    };
    const swEdit = await create(c, "/admin/software/new/", swForm);
    expect(swEdit).toMatch(/^\/admin\/software\/\d+\/$/);
    const swId = swEdit.match(/(\d+)\/$/)?.[1] ?? "";

    // Draft: not public, not in search or sitemap; preview needs a session.
    const anon = new Client();
    expect((await anon.req(`/software/${swSlug}/`)).res.status).toBe(404);
    expect((await anon.req(`/preview/software/${swId}/`)).res.status).toBe(303);
    const preview = await c.req(`/preview/software/${swId}/`);
    expect(preview.res.status).toBe(200);
    expect(preview.text).toContain("This content is not public.");
    expect(preview.res.headers.get("x-robots-tag")).toContain("noindex");

    for (const a of ["submit", "approve", "publish"]) await workflow(c, swEdit, a);
    const live = await anon.req(`/software/${swSlug}/`);
    expect(live.res.status).toBe(200);
    expect(live.text).toContain(`E2E App ${run}`);
    expect(live.text).toContain(`<link rel="canonical" href="https://findbetteralternatives.com/software/${swSlug}/"`);
    expect(live.text).not.toContain("Preview (status");
    expect((await anon.req(`/categories/${catSlug}/`)).text).toContain(`/software/${swSlug}/`);
    expect((await anon.req(`/search/?q=${encodeURIComponent(`E2E App ${run}`)}`)).text).toContain(
      `/software/${swSlug}/`,
    );

    // Slug change on a published record leaves a 301 from the old URL.
    const editPage = await c.req(swEdit);
    const renamed = `${swSlug}-renamed`;
    const save = await c.req(swEdit, {
      method: "POST",
      form: { ...swForm, slug: renamed, op: "save", version: versionOf(editPage.text), _csrf: await c.csrf() },
    });
    expect(save.res.status).toBe(200);
    const old = await anon.req(`/software/${swSlug}/`);
    expect(old.res.status).toBe(301);
    expect(old.res.headers.get("location")).toContain(`/software/${renamed}/`);

    // Add New Page: a general page goes live at /{slug}/ with no code change.
    const pageSlug = `e2e-page-${run}`;
    const pageEdit = await create(c, "/admin/pages/new/", {
      template: "page",
      title: `E2E Page ${run}`,
      slug: pageSlug,
      excerpt: "A page created from the admin.",
      body_blocks: JSON.stringify([
        { type: "rich_text", markdown: "Hello from the **CMS**. <script>alert(1)</script>" },
      ]),
    });
    expect((await anon.req(`/${pageSlug}/`)).res.status).toBe(404);
    for (const a of ["submit", "approve", "publish"]) await workflow(c, pageEdit, a);
    const pub = await anon.req(`/${pageSlug}/`);
    expect(pub.res.status).toBe(200);
    expect(pub.text).toContain("<strong>CMS</strong>");
    expect(pub.text).not.toContain("<script>alert(1)</script>");

    // Unpublish removes it from public view again.
    await workflow(c, pageEdit, "unpublish");
    expect((await anon.req(`/${pageSlug}/`)).res.status).toBe(404);
  });
});
