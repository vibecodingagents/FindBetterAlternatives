import { describe, expect, it } from "vitest";
import { Client } from "./client";
import { admin, create } from "./flows";
import { base32Decode, hotp, stepAt } from "~/lib/auth/totp";

const run = `${Date.now().toString(36)}q`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alertText = (html: string) => html.match(/role="alert"[^>]*>([^]*?)<\//)?.[1]?.trim();

describe("two-factor sign-in over HTTP", () => {
  it("enrolls on the account page and then requires the code at sign-in", async () => {
    const root = await admin();
    const email = `mfa-${run}@example.test`;
    const password = "mfa test passphrase 456";
    const userPath = await create(root, "/admin/users/new/", {
      email,
      display_name: "MFA User",
      role: "editor",
      password,
    });

    const u = new Client();
    expect((await u.login(email, password)).res.status).toBe(303);
    const begin = await u.req("/admin/account/", {
      method: "POST",
      form: { action: "mfa_begin", _csrf: await u.csrf("/admin/account/") },
    });
    const secret = begin.text.match(/data-totp-secret[^>]*>([^<]+)</)?.[1]?.replace(/\s/g, "") ?? "";
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    const confirm = await u.req("/admin/account/", {
      method: "POST",
      form: {
        action: "mfa_confirm",
        code: await hotp(base32Decode(secret), stepAt(Date.now())),
        _csrf: await u.csrf("/admin/account/"),
      },
    });
    expect(confirm.res.status, alertText(confirm.text)).toBe(200);
    expect(confirm.text).toContain("data-recovery-codes");
    const recovery = confirm.text.match(/<li>([0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4})<\/li>/)?.[1] ?? "";
    expect(recovery).not.toBe("");

    // Fresh sign-in: the password alone only reaches the MFA step.
    const c = new Client();
    const login = await c.login(email, password);
    expect(login.res.headers.get("location")).toMatch(/^\/admin\/login\/mfa\//);
    const blocked = await c.req("/admin/software/");
    expect(blocked.res.status).toBe(303);
    expect(blocked.res.headers.get("location")).toMatch(/^\/admin\/login\/mfa\//);
    const csrf = async () => (await c.req("/admin/login/mfa/")).text.match(/name="_csrf" value="([^"]+)"/)?.[1] ?? "";
    const wrong = await c.req("/admin/login/mfa/", { method: "POST", form: { code: "000000", _csrf: await csrf() } });
    expect(wrong.res.status).toBe(401);
    const ok = await c.req("/admin/login/mfa/?next=%2Fadmin%2Fsoftware%2F", {
      method: "POST",
      form: { code: recovery, _csrf: await csrf() },
    });
    expect(ok.res.status).toBe(303);
    expect(ok.res.headers.get("location")).toBe("/admin/account/?recovery_used=1");
    expect((await c.req("/admin/software/")).res.status).toBe(200);

    // An administrator can reset a locked-out user's MFA; the user is signed out everywhere.
    const reset = await root.req(userPath, {
      method: "POST",
      form: { action: "mfa_reset", _csrf: await root.csrf(userPath) },
    });
    expect(reset.res.status).toBe(200);
    expect(reset.text).toMatch(/Status: <strong>off<\/strong>/);
    expect((await c.req("/admin/software/")).res.status).toBe(303);
    const again = await new Client().login(email, password);
    expect(again.res.headers.get("location")).toBe("/admin/");
  });
});

describe("inquiry form over HTTP", () => {
  it("accepts a genuine message, refuses instant posts and silently drops honeypot hits", async () => {
    const anon = new Client();
    const form = await anon.req("/inquiry/?kind=submission&from=/categories/");
    expect(form.res.status).toBe(200);
    expect(form.res.headers.get("x-robots-tag") ?? form.text).toMatch(/noindex/);
    const ts = form.text.match(/name="ts" value="([^"]+)"/)?.[1] ?? "";
    const fields = {
      ts,
      from: "/categories/",
      kind: "submission",
      name: "E2E Visitor",
      email: "visitor@example.test",
      subject_url: "https://tool.example.com/",
      message: `Please review our tool ${run}.`,
    };
    const fast = await anon.req("/inquiry/", { method: "POST", form: fields });
    expect(fast.res.status).toBe(422);
    expect(fast.text).toContain(`Please review our tool ${run}.`);

    await sleep(3_100);
    const trap = await anon.req("/inquiry/", {
      method: "POST",
      form: { ...fields, website: "http://spam.example", message: `Honeypot ${run}` },
    });
    expect(trap.res.status).toBe(200);
    expect(trap.text).toContain("your message was sent");
    const invalid = await anon.req("/inquiry/", { method: "POST", form: { ...fields, email: "nope" } });
    expect(invalid.res.status).toBe(422);
    const sent = await anon.req("/inquiry/", { method: "POST", form: fields });
    expect(sent.res.status).toBe(200);
    expect(sent.text).toContain("your message was sent");
    expect(sent.text).toContain('href="/categories/"');
    const cross = await anon.req("/inquiry/", { method: "POST", form: fields, crossOrigin: true });
    expect(cross.res.status).toBe(403);

    const root = await admin();
    const inbox = await root.req("/admin/inquiries/?status=new");
    expect(inbox.res.status).toBe(200);
    expect(inbox.text).toContain(`Please review our tool ${run}.`);
    expect(inbox.text).not.toContain(`Honeypot ${run}`);
  });
});
