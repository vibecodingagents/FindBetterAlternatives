import { assertCan } from "./auth/permissions";
import { auditStatement } from "./audit";
import { NotFoundError, ValidationError } from "./errors";
import { nowIso } from "./time";
import { safeHttpUrl } from "./validation";
import type { Actor } from "./content/store";

/**
 * Visitor inquiries (contact, tool submissions, corrections, advertising). Spam defences that need no third party
 * and no JavaScript: a hidden honeypot field, a signed render timestamp (too-fast or stale submissions are refused),
 * a per-IP rate limit (in the route) and a link-count heuristic that files suspicious messages under "spam".
 */
export const KINDS = ["contact", "submission", "correction", "advertising"] as const;
export type InquiryKind = (typeof KINDS)[number];
export const STATUSES = ["new", "in_progress", "resolved", "spam"] as const;
export type InquiryStatus = (typeof STATUSES)[number];

export const KIND_LABELS: Record<InquiryKind, string> = {
  contact: "General contact",
  submission: "Software submission",
  correction: "Correction",
  advertising: "Advertising",
};

export const MIN_FILL_MS = 3_000;
export const MAX_FORM_AGE_MS = 24 * 60 * 60 * 1000;

async function hmacHex(secret: string, msg: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`inquiry|${msg}`)));
  return [...sig.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const secretOr = (s: string | undefined) => s || "local-dev-form-secret";

/** Hidden form field proving when the form was rendered (signed, so it cannot be forged or backdated). */
export async function formToken(secret: string | undefined, nowMs = Date.now()): Promise<string> {
  return `${nowMs}.${await hmacHex(secretOr(secret), String(nowMs))}`;
}

export async function checkFormToken(
  secret: string | undefined,
  token: string,
  nowMs = Date.now(),
): Promise<"ok" | "too_fast" | "expired" | "invalid"> {
  const [ts, sig] = token.split(".");
  if (!ts || !sig || !/^\d{10,16}$/.test(ts)) return "invalid";
  const expected = await hmacHex(secretOr(secret), ts);
  if (expected.length !== sig.length) return "invalid";
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  if (diff !== 0) return "invalid";
  const age = nowMs - Number(ts);
  if (age < MIN_FILL_MS) return "too_fast";
  if (age > MAX_FORM_AGE_MS || age < -60_000) return "expired";
  return "ok";
}

export interface InquiryInput {
  kind: string;
  name: string;
  email: string;
  subjectUrl: string;
  message: string;
}

export function validateInquiry(i: InquiryInput) {
  const e: Record<string, string> = {};
  if (!(KINDS as readonly string[]).includes(i.kind)) e["kind"] = "Choose what your message is about.";
  if (i.name.length > 120) e["name"] = "Keep your name under 120 characters.";
  if (!i.email || i.email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(i.email))
    e["email"] = "Enter an email address so we can reply.";
  const url = i.subjectUrl ? safeHttpUrl(i.subjectUrl) : null;
  if (i.subjectUrl && (!url || i.subjectUrl.length > 500)) e["subject_url"] = "Enter a full web address (https://…).";
  if (i.message.length < 10) e["message"] = "Please write at least a sentence.";
  if (i.message.length > 5000) e["message"] = "Keep the message under 5000 characters.";
  if (Object.keys(e).length) throw new ValidationError(e);
  return { kind: i.kind as InquiryKind, name: i.name || null, email: i.email, subjectUrl: url, message: i.message };
}

/** Heuristic spam score in [0, 1]; ≥ 0.5 is filed as spam (still reviewable in the inbox). */
export function spamScore(message: string): number {
  const links = (message.match(/https?:\/\//gi) ?? []).length;
  let score = links > 3 ? 0.6 : links > 1 ? 0.2 : 0;
  if (/\[url=|<a\s+href/i.test(message)) score += 0.5;
  return Math.min(1, score);
}

export async function saveInquiry(db: D1Database, input: InquiryInput, now = nowIso()): Promise<number> {
  const v = validateInquiry(input);
  const score = spamScore(v.message);
  const row = await db
    .prepare(
      `INSERT INTO inquiries (kind, name, email, subject_url, message, status, spam_score, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    )
    .bind(v.kind, v.name, v.email, v.subjectUrl, v.message, score >= 0.5 ? "spam" : "new", score, now)
    .first<{ id: number }>();
  if (!row) throw new Error("Inquiry was not saved.");
  return row.id;
}

export interface InquiryRow {
  id: number;
  kind: InquiryKind;
  name: string | null;
  email: string | null;
  subject_url: string | null;
  message: string;
  status: InquiryStatus;
  spam_score: number | null;
  created_at: string;
  handled_by: number | null;
  handled_at: string | null;
  internal_note: string | null;
  handler_name?: string | null;
}

const PAGE = 50;

export async function listInquiries(db: D1Database, actor: Actor, status: string, page = 1) {
  assertCan(actor.role, "inquiries.manage");
  const st = (STATUSES as readonly string[]).includes(status) ? status : "new";
  // Spam is kept for 30 days so a false positive can be rescued, then removed.
  await db
    .prepare("DELETE FROM inquiries WHERE status = 'spam' AND created_at < ?")
    .bind(new Date(Date.now() - 30 * 86_400_000).toISOString())
    .run();
  const [rows, counts] = await Promise.all([
    db
      .prepare(
        `SELECT id, kind, name, email, subject_url, substr(message, 1, 200) AS message, status, spam_score, created_at,
           handled_by, handled_at, internal_note FROM inquiries WHERE status = ? ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      )
      .bind(st, PAGE + 1, (Math.max(1, page) - 1) * PAGE)
      .all<InquiryRow>(),
    db.prepare("SELECT status, COUNT(*) AS n FROM inquiries GROUP BY status").all<{ status: string; n: number }>(),
  ]);
  return {
    status: st as InquiryStatus,
    rows: rows.results.slice(0, PAGE),
    hasMore: rows.results.length > PAGE,
    counts: Object.fromEntries(counts.results.map((c) => [c.status, c.n])) as Partial<Record<InquiryStatus, number>>,
  };
}

export async function getInquiry(db: D1Database, actor: Actor, id: number) {
  assertCan(actor.role, "inquiries.manage");
  return db
    .prepare(
      `SELECT i.*, u.display_name AS handler_name FROM inquiries i LEFT JOIN users u ON u.id = i.handled_by WHERE i.id = ?`,
    )
    .bind(id)
    .first<InquiryRow>();
}

export async function updateInquiry(db: D1Database, actor: Actor, id: number, input: { status: string; note: string }) {
  assertCan(actor.role, "inquiries.manage");
  if (!(STATUSES as readonly string[]).includes(input.status))
    throw new ValidationError({ status: "Choose a status." });
  if (input.note.length > 2000) throw new ValidationError({ internal_note: "Keep the note under 2000 characters." });
  const now = nowIso();
  const res = await db.batch([
    db
      .prepare("UPDATE inquiries SET status = ?, internal_note = ?, handled_by = ?, handled_at = ? WHERE id = ?")
      .bind(input.status, input.note || null, actor.id, now, id),
    auditStatement(db, {
      actorId: actor.id,
      action: "inquiry.update",
      entityType: "inquiry",
      entityId: id,
      summary: `status=${input.status}`,
    }),
  ]);
  if (!res[0]?.meta.changes) throw new NotFoundError("Inquiry not found.");
}

/** Permanent deletion (personal data): nothing is kept except the audit entry. */
export async function deleteInquiry(db: D1Database, actor: Actor, id: number) {
  assertCan(actor.role, "inquiries.manage");
  const res = await db.batch([
    db.prepare("DELETE FROM inquiries WHERE id = ?").bind(id),
    auditStatement(db, { actorId: actor.id, action: "inquiry.delete", entityType: "inquiry", entityId: id }),
  ]);
  if (!res[0]?.meta.changes) throw new NotFoundError("Inquiry not found.");
}

export const newInquiryCount = async (db: D1Database) =>
  (await db.prepare("SELECT COUNT(*) AS n FROM inquiries WHERE status = 'new'").first<{ n: number }>())?.n ?? 0;
