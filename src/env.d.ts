/// <reference types="astro/client" />

/** Secrets set with `wrangler secret put` (or `.dev.vars` locally). Never exposed to the client. */
declare namespace Cloudflare {
  interface Env {
    SESSION_SECRET?: string;
    TOTP_ENC_KEY?: string;
    /** Resend API key (sending access only). Without it, inquiries are not emailed. */
    RESEND_API_KEY?: string;
    NOTIFY_EMAIL_TO?: string;
    NOTIFY_EMAIL_FROM?: string;
  }
}

declare namespace App {
  interface Locals {
    user: import("~/lib/auth/session").SessionUser | null;
    session: import("~/lib/auth/session").SessionRecord | null;
    /** Per-request memo of the ads configuration and consent state (see lib/monetization/ads.ts). */
    /** Set while a password-authenticated session still has to pass the TOTP step; `user` stays null meanwhile. */
    mfaPendingUserId?: number;
    analytics?: ReturnType<typeof import("~/lib/analytics").getAnalytics>;
    ads?: Promise<import("~/lib/monetization/ads").AdsContext>;
    /** Visitor is in the EEA, UK or Switzerland (or the country is unknown); set by middleware. */
    consentRegion?: boolean;
  }
}
