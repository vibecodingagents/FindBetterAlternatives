import { expect } from "vitest";
import { Client } from "./client";

/** Shared admin flows for end-to-end tests. */
export const versionOf = (html: string) => html.match(/name="version" value="(\d+)"/)?.[1] ?? "";

export async function admin() {
  const c = new Client();
  await c.login();
  return c;
}

export async function create(c: Client, path: string, form: Record<string, string>): Promise<string> {
  const { res, text } = await c.req(path, { method: "POST", form: { ...form, _csrf: await c.csrf() } });
  expect(res.status, text.slice(0, 500)).toBe(303);
  return res.headers.get("location")?.replace(/\?.*$/, "") ?? "";
}

export async function workflow(c: Client, editPath: string, action: string) {
  const page = await c.req(editPath);
  const { res, text } = await c.req(editPath, {
    method: "POST",
    form: { op: "workflow", action, version: versionOf(page.text), _csrf: await c.csrf() },
  });
  expect(res.status, text.match(/role="alert"[^]*?<\/div>/)?.[0]).toBe(200);
  return text;
}

/** Creates and publishes a category and a software profile; returns their slugs and ids. */
export async function publishedApp(c: Client, run: string) {
  const catSlug = `e2e-mcat-${run}`;
  const catEdit = await create(c, "/admin/categories/new/", {
    name: `E2E Monetization ${run}`,
    slug: catSlug,
    description: "Category created by the monetization end-to-end test.",
    intro_blocks: "[]",
  });
  const catId = catEdit.match(/(\d+)\/$/)?.[1] ?? "";
  for (const a of ["submit", "approve", "publish"]) await workflow(c, catEdit, a);
  const swSlug = `e2e-mapp-${run}`;
  const swEdit = await create(c, "/admin/software/new/", {
    name: `E2E Paid App ${run}`,
    slug: swSlug,
    tagline: "An application created by the monetization end-to-end test.",
    summary:
      "A fictional product used only by automated tests. This summary is long enough to pass the readiness rules.",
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
  });
  const swId = swEdit.match(/(\d+)\/$/)?.[1] ?? "";
  for (const a of ["submit", "approve", "publish"]) await workflow(c, swEdit, a);
  return { catSlug, catId, swSlug, swId };
}
