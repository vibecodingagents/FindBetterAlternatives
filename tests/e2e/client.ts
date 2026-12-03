/** Minimal cookie-aware HTTP client for end-to-end tests against `wrangler dev`. */
export const BASE = process.env["E2E_BASE_URL"] ?? "http://localhost:8787";
export const ADMIN_EMAIL = "e2e-admin@example.test";
export const ADMIN_PASSWORD = "e2e admin passphrase 123";

export class Client {
  cookies = new Map<string, string>();

  async req(path: string, init: RequestInit & { form?: Record<string, string>; crossOrigin?: boolean } = {}) {
    const headers = new Headers(init.headers);
    if (this.cookies.size) headers.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    let body = init.body;
    if (init.form) {
      body = new URLSearchParams(init.form).toString();
      headers.set("content-type", "application/x-www-form-urlencoded");
    }
    if (init.method && init.method !== "GET") headers.set("origin", init.crossOrigin ? "https://evil.example" : BASE);
    const res = await fetch(BASE + path, { ...init, body: body ?? null, headers, redirect: "manual" });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const [k, ...v] = (pair ?? "").split("=");
      if (!k) continue;
      const value = v.join("=");
      if (!value || /max-age=0|expires=thu, 01 jan 1970/i.test(c)) this.cookies.delete(k.trim());
      else this.cookies.set(k.trim(), value);
    }
    return { res, text: await res.text() };
  }

  async login(email = ADMIN_EMAIL, password = ADMIN_PASSWORD) {
    return this.req("/admin/login/", { method: "POST", form: { email, password } });
  }

  /** Reads the CSRF token embedded in any admin page. */
  async csrf(path = "/admin/"): Promise<string> {
    const { text } = await this.req(path);
    const m = text.match(/name="csrf-token" content="([^"]+)"/);
    if (!m?.[1]) throw new Error(`No CSRF token on ${path}`);
    return m[1];
  }
}
