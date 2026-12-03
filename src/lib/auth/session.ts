import { randomToken, sha256Hex } from "./crypto";
import { hashPassword, verifyPassword } from "./password";
import { isRole, type Role } from "./permissions";
import { addMs, nowIso } from "../time";

export const SESSION_IDLE_MS = 12 * 60 * 60 * 1000;
export const SESSION_ABSOLUTE_MS = 7 * 24 * 60 * 60 * 1000;
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;
export const MAX_FAILED_LOGINS = 10;
export const LOCKOUT_MS = 15 * 60 * 1000;

export interface SessionUser {
  id: number;
  email: string;
  display_name: string;
  role: Role;
}

export interface SessionRecord {
  id: string;
  user_id: number;
  csrf_token: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
}

/** `__Host-` prefix requires HTTPS; plain-HTTP local development uses an unprefixed name. */
export function sessionCookieName(secure: boolean): string {
  return secure ? "__Host-fba_session" : "fba_session";
}

export function sessionCookieOptions(secure: boolean, expiresAt: string) {
  return {
    httpOnly: true,
    secure,
    sameSite: "strict" as const,
    path: "/",
    expires: new Date(expiresAt),
  };
}

export async function createSession(
  db: D1Database,
  userId: number,
  meta: { userAgent?: string | null; ipHash?: string | null },
  now = nowIso(),
): Promise<{ token: string; csrfToken: string; expiresAt: string; id: string }> {
  const token = randomToken(32);
  const id = await sha256Hex(token);
  const csrfToken = randomToken(32);
  const expiresAt = addMs(now, SESSION_ABSOLUTE_MS);
  await db
    .prepare(
      `INSERT INTO sessions (id, user_id, csrf_token, created_at, last_seen_at, expires_at, user_agent, ip_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, userId, csrfToken, now, now, expiresAt, meta.userAgent?.slice(0, 300) ?? null, meta.ipHash ?? null)
    .run();
  return { token, csrfToken, expiresAt, id };
}

interface SessionJoinRow extends SessionRecord {
  mfa_passed: number;
  mfa_enabled: number;
  email: string;
  display_name: string;
  role: string;
  is_active: number;
}

/** Resolves a raw cookie token to an active session + user, enforcing idle and absolute expiry. */
export async function validateSession(
  db: D1Database,
  token: string | undefined,
  now = nowIso(),
): Promise<{ user: SessionUser; session: SessionRecord; mfaPending: boolean } | null> {
  if (!token || token.length > 100) return null;
  const id = await sha256Hex(token);
  const row = await db
    .prepare(
      `SELECT s.id, s.user_id, s.csrf_token, s.created_at, s.last_seen_at, s.expires_at, s.mfa_passed,
              u.mfa_enabled, u.email, u.display_name, u.role, u.is_active
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`,
    )
    .bind(id)
    .first<SessionJoinRow>();
  if (!row) return null;
  const nowMs = Date.parse(now);
  const expired = Date.parse(row.expires_at) <= nowMs || Date.parse(row.last_seen_at) + SESSION_IDLE_MS <= nowMs;
  if (expired || row.is_active !== 1 || !isRole(row.role)) {
    await db.prepare("DELETE FROM sessions WHERE id = ?").bind(id).run();
    return null;
  }
  if (nowMs - Date.parse(row.last_seen_at) > TOUCH_INTERVAL_MS) {
    await db.prepare("UPDATE sessions SET last_seen_at = ? WHERE id = ?").bind(now, id).run();
  }
  return {
    user: { id: row.user_id, email: row.email, display_name: row.display_name, role: row.role },
    session: {
      id: row.id,
      user_id: row.user_id,
      csrf_token: row.csrf_token,
      created_at: row.created_at,
      last_seen_at: row.last_seen_at,
      expires_at: row.expires_at,
    },
    // Signed in with a password but the account has two-factor sign-in on and this session has not passed it yet.
    mfaPending: row.mfa_enabled === 1 && row.mfa_passed !== 1,
  };
}

export async function revokeSession(db: D1Database, sessionId: string): Promise<void> {
  await db.prepare("DELETE FROM sessions WHERE id = ?").bind(sessionId).run();
}

export async function revokeUserSessions(db: D1Database, userId: number, exceptSessionId?: string): Promise<void> {
  await db
    .prepare("DELETE FROM sessions WHERE user_id = ? AND id <> ?")
    .bind(userId, exceptSessionId ?? "")
    .run();
}

interface UserAuthRow {
  id: number;
  password_hash: string;
  is_active: number;
  failed_logins: number;
  locked_until: string | null;
}

export type AuthResult = { ok: true; userId: number } | { ok: false; reason: "invalid" | "locked" | "inactive" };

// Verifying against a dummy hash for unknown emails keeps response timing uniform.
let dummyHash: Promise<string> | null = null;

export async function authenticate(
  db: D1Database,
  email: string,
  password: string,
  now = nowIso(),
): Promise<AuthResult> {
  const user = await db
    .prepare("SELECT id, password_hash, is_active, failed_logins, locked_until FROM users WHERE email = ?")
    .bind(email.trim().toLowerCase())
    .first<UserAuthRow>();
  if (!user) {
    dummyHash ??= hashPassword("timing-equaliser-not-a-real-password");
    await verifyPassword(password, await dummyHash);
    return { ok: false, reason: "invalid" };
  }
  if (user.locked_until && Date.parse(user.locked_until) > Date.parse(now)) return { ok: false, reason: "locked" };
  const valid = await verifyPassword(password, user.password_hash);
  if (!valid) {
    const failures = user.failed_logins + 1;
    const lockedUntil = failures >= MAX_FAILED_LOGINS ? addMs(now, LOCKOUT_MS) : null;
    await db
      .prepare("UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?")
      .bind(lockedUntil ? 0 : failures, lockedUntil, user.id)
      .run();
    return { ok: false, reason: lockedUntil ? "locked" : "invalid" };
  }
  if (user.is_active !== 1) return { ok: false, reason: "inactive" };
  await db
    .prepare("UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = ? WHERE id = ?")
    .bind(now, user.id)
    .run();
  return { ok: true, userId: user.id };
}
