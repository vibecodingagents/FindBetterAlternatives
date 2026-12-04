import { KIND_LABELS, type InquiryKind } from "./inquiries";

/**
 * Emails each new (non-spam) inquiry to the site inbox through Resend's HTTP API. Switched off until the Worker has a
 * RESEND_API_KEY secret, so without it inquiries are only kept in Admin → Inquiries. The visitor's address goes in
 * Reply-To (never From), so replying answers them directly while the message is sent from our own verified domain.
 */
export interface NotifyEnv {
  RESEND_API_KEY?: string;
  NOTIFY_EMAIL_TO?: string;
  NOTIFY_EMAIL_FROM?: string;
  APP_ENV?: string;
}

export interface NotifyInquiry {
  id: number;
  kind: InquiryKind;
  name: string | null;
  email: string;
  subjectUrl: string | null;
  message: string;
}

export const DEFAULT_NOTIFY_TO = "hello@findbetteralternatives.com";
export const DEFAULT_NOTIFY_FROM = "FindBetterAlternatives <forms@findbetteralternatives.com>";

const oneLine = (s: string, max: number) =>
  s
    .replace(/[\r\n\t]+/g, " ")
    .trim()
    .slice(0, max);
const EMAIL_RE = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

/** The email payload (Resend's /emails format). Plain text only, so no visitor input is ever rendered as HTML. */
export function inquiryEmail(env: NotifyEnv, q: NotifyInquiry, origin: string) {
  const label = KIND_LABELS[q.kind];
  const envTag = env.APP_ENV && env.APP_ENV !== "production" ? `${env.APP_ENV} · ` : "";
  const who = oneLine(q.name || q.email, 80);
  const lines = [
    `New ${label.toLowerCase()} message from FindBetterAlternatives.com`,
    "",
    `Name: ${q.name ? oneLine(q.name, 120) : "(not given)"}`,
    `Email: ${q.email}`,
    ...(q.subjectUrl ? [`Web address: ${q.subjectUrl}`] : []),
    "",
    "Message:",
    q.message,
    "",
    "—",
    `Open in admin: ${origin}/admin/inquiries/${q.id}/`,
    "Reply to this email to answer the sender directly.",
  ];
  return {
    from: env.NOTIFY_EMAIL_FROM || DEFAULT_NOTIFY_FROM,
    to: [env.NOTIFY_EMAIL_TO || DEFAULT_NOTIFY_TO],
    ...(EMAIL_RE.test(q.email) ? { reply_to: q.email } : {}),
    subject: `[${envTag}${label}] ${who}`,
    text: lines.join("\n"),
  };
}

export async function sendInquiryEmail(
  env: NotifyEnv,
  q: NotifyInquiry,
  origin: string,
  fetchFn: typeof fetch = fetch,
): Promise<"sent" | "off" | "failed"> {
  if (!env.RESEND_API_KEY) return "off";
  try {
    const res = await fetchFn("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
        // Resend drops a repeat with the same key, so a retry never sends the same inquiry twice.
        "Idempotency-Key": `inquiry-${q.id}`,
      },
      body: JSON.stringify(inquiryEmail(env, q, origin)),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return "sent";
    // Logged without the visitor's details; the inquiry itself is safe in the database either way.
    console.error(`Inquiry ${q.id}: email notification failed with HTTP ${res.status}`);
    return "failed";
  } catch (e) {
    console.error(`Inquiry ${q.id}: email notification failed (${e instanceof Error ? e.name : "error"})`);
    return "failed";
  }
}
