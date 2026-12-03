/// <reference types="astro/client" />

/** Secrets set with `wrangler secret put` (or `.dev.vars` locally). Never exposed to the client. */
declare namespace Cloudflare {
  interface Env {
    SESSION_SECRET?: string;
  }
}

declare namespace App {
  interface Locals {
    user: import("~/lib/auth/session").SessionUser | null;
    session: import("~/lib/auth/session").SessionRecord | null;
  }
}
