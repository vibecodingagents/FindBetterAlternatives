import { describe, expect, it } from "vitest";
import { Client } from "./client";

describe("admin authentication over HTTP", () => {
  it("redirects anonymous visitors to the login page and marks admin noindex/no-store", async () => {
    const { res } = await new Client().req("/admin/software/");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/admin/login/?next=%2Fadmin%2Fsoftware%2F");
    const login = await new Client().req("/admin/login/");
    expect(login.res.headers.get("x-robots-tag")).toContain("noindex");
    expect(login.res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("rejects wrong credentials and cross-origin login posts", async () => {
    const c = new Client();
    expect((await c.login(undefined, "wrong password here")).res.status).toBe(401);
    const cross = await c.req("/admin/login/", {
      method: "POST",
      form: { email: "x", password: "y" },
      crossOrigin: true,
    });
    expect(cross.res.status).toBe(403);
    expect(c.cookies.size).toBe(0);
  });

  it("signs in with an HttpOnly SameSite=Strict session cookie", async () => {
    const c = new Client();
    const { res } = await c.login();
    expect(res.status).toBe(303);
    const cookie = res.headers.getSetCookie().find((s) => s.startsWith("fba_session="));
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    const dash = await c.req("/admin/");
    expect(dash.res.status).toBe(200);
    expect(dash.text).toContain("Dashboard");
  });

  it("rejects state-changing requests without a valid CSRF token", async () => {
    const c = new Client();
    await c.login();
    const noToken = await c.req("/admin/account/", { method: "POST", form: { action: "revoke_others" } });
    expect(noToken.res.status).toBe(403);
    const badToken = await c.req("/admin/account/", {
      method: "POST",
      form: { action: "revoke_others", _csrf: "forged" },
    });
    expect(badToken.res.status).toBe(403);
    const ok = await c.req("/admin/account/", {
      method: "POST",
      form: { action: "revoke_others", _csrf: await c.csrf() },
    });
    expect(ok.res.status).toBe(200);
  });

  it("logout revokes the session server-side", async () => {
    const c = new Client();
    await c.login();
    const stolen = new Map(c.cookies);
    await c.req("/admin/logout/", { method: "POST", form: { _csrf: await c.csrf() } });
    const replay = new Client();
    replay.cookies = stolen;
    expect((await replay.req("/admin/")).res.status).toBe(303);
  });
});
