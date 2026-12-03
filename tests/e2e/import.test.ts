import { describe, expect, it } from "vitest";
import { BASE, Client } from "./client";

const run = Date.now().toString(36);

async function upload(c: Client, csv: string, name = "e2e.csv") {
  const form = new FormData();
  form.set("_csrf", await c.csrf("/admin/import/"));
  form.set("file", new File([csv], name, { type: "text/csv" }));
  const headers = new Headers({ origin: BASE, cookie: [...c.cookies].map(([k, v]) => `${k}=${v}`).join("; ") });
  return fetch(`${BASE}/admin/import/`, { method: "POST", body: form, headers, redirect: "manual" });
}

describe("bulk import over HTTP", () => {
  it("previews, approves and commits a CSV as drafts, with an error report", async () => {
    const c = new Client();
    await c.login();
    const csv = [
      "name,slug,official_url",
      `E2E Import A ${run},e2e-import-a-${run},https://a-${run}.example.com`,
      `E2E Import B ${run},e2e-import-b-${run},https://b-${run}.example.com`,
      `Bad ${run},bad-${run},javascript:alert(1)`,
    ].join("\n");
    const res = await upload(c, csv);
    expect(res.status).toBe(303);
    const jobPath = res.headers.get("location") ?? "";
    expect(jobPath).toMatch(/^\/admin\/import\/\d+\/$/);

    const preview = await c.req(jobPath);
    expect(preview.text).toContain("Approve import (2 new drafts)");
    const report = await c.req(`${jobPath}errors.csv`);
    expect(report.res.headers.get("content-type")).toContain("text/csv");
    expect(report.text).toContain("4,invalid,official_url");

    await c.req(jobPath, { method: "POST", form: { op: "approve", _csrf: await c.csrf() } });
    const commit = await c.req(`${jobPath}commit/`, {
      method: "POST",
      headers: { "X-CSRF-Token": await c.csrf() },
    });
    expect(JSON.parse(commit.text)).toMatchObject({ committed: 2, remaining: 0, status: "completed" });
    // Drafts are not public.
    expect((await new Client().req(`/software/e2e-import-a-${run}/`)).res.status).toBe(404);

    // Same file again: zero new rows.
    const again = await upload(c, csv);
    const second = await c.req(again.headers.get("location") ?? "");
    expect(second.text).toContain("This exact file was uploaded before");
    expect(second.text).not.toContain("Approve import (1");
  });

  it("refuses imports from anonymous users and without CSRF", async () => {
    const anon = await new Client().req("/admin/import/", { method: "POST", form: { x: "1" } });
    expect(anon.res.status).toBe(401);
    const c = new Client();
    await c.login();
    const noCsrf = await c.req("/admin/import/1/commit/", { method: "POST" });
    expect(noCsrf.res.status).toBe(403);
  });
});
