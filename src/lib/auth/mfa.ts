import { audit } from "../audit";
import { ValidationError, WorkflowError } from "../errors";
import { nowIso } from "../time";
import { sha256Hex } from "./crypto";
import {
  base32Encode,
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  generateSecret,
  isValidEncKey,
  normalizeRecoveryCode,
  otpauthUri,
  verifyTotp,
} from "./totp";

/** Optional TOTP two-factor sign-in for admin users. Secrets are AES-GCM encrypted with TOTP_ENC_KEY. */
interface MfaRow {
  email: string;
  totp_secret_enc: string | null;
  mfa_enabled: number;
  totp_last_step: number | null;
}

const row = (db: D1Database, userId: number) =>
  db
    .prepare("SELECT email, totp_secret_enc, mfa_enabled, totp_last_step FROM users WHERE id = ?")
    .bind(userId)
    .first<MfaRow>();

function requireKey(key: string | undefined): string {
  if (!isValidEncKey(key))
    throw new WorkflowError("Two-factor sign-in is not available: the server's TOTP_ENC_KEY secret is not configured.");
  return key;
}

export async function mfaStatus(db: D1Database, userId: number) {
  const r = await row(db, userId);
  const remaining = await db
    .prepare("SELECT COUNT(*) AS n FROM mfa_recovery_codes WHERE user_id = ? AND used_at IS NULL")
    .bind(userId)
    .first<{ n: number }>();
  return {
    enabled: r?.mfa_enabled === 1,
    pending: !!r?.totp_secret_enc && r.mfa_enabled !== 1,
    recoveryLeft: remaining?.n ?? 0,
  };
}

/** Starts (or restarts) enrollment: stores a new encrypted secret, still disabled until a code confirms it. */
export async function beginEnrollment(db: D1Database, key: string | undefined, userId: number) {
  const k = requireKey(key);
  const r = await row(db, userId);
  if (!r) throw new WorkflowError("User not found.");
  if (r.mfa_enabled === 1) throw new WorkflowError("Two-factor sign-in is already on.");
  const secret = generateSecret();
  await db
    .prepare(
      "UPDATE users SET totp_secret_enc = ?, totp_last_step = NULL, updated_at = ? WHERE id = ? AND mfa_enabled = 0",
    )
    .bind(await encryptSecret(k, secret, userId), nowIso(), userId)
    .run();
  const b32 = base32Encode(secret);
  return { secret: b32, uri: otpauthUri(b32, r.email) };
}

/** Re-displays the pending secret so the user can finish enrollment after a typo. */
export async function pendingEnrollment(db: D1Database, key: string | undefined, userId: number) {
  const r = await row(db, userId);
  if (!r?.totp_secret_enc || r.mfa_enabled === 1 || !isValidEncKey(key)) return null;
  const b32 = base32Encode(await decryptSecret(key, r.totp_secret_enc, userId));
  return { secret: b32, uri: otpauthUri(b32, r.email) };
}

async function storeRecoveryCodes(
  db: D1Database,
  userId: number,
): Promise<{ codes: string[]; stmts: D1PreparedStatement[] }> {
  const codes = generateRecoveryCodes();
  const stmts = [db.prepare("DELETE FROM mfa_recovery_codes WHERE user_id = ?").bind(userId)];
  for (const c of codes)
    stmts.push(
      db
        .prepare("INSERT INTO mfa_recovery_codes (user_id, code_hash) VALUES (?, ?)")
        .bind(userId, await sha256Hex(normalizeRecoveryCode(c))),
    );
  return { codes, stmts };
}

/** Confirms enrollment with a code from the app; returns one-time recovery codes to show once. */
export async function confirmEnrollment(
  db: D1Database,
  key: string | undefined,
  userId: number,
  code: string,
  sessionId: string,
): Promise<string[]> {
  const k = requireKey(key);
  const r = await row(db, userId);
  if (!r?.totp_secret_enc || r.mfa_enabled === 1) throw new WorkflowError("Start the set-up again.");
  const step = await verifyTotp(await decryptSecret(k, r.totp_secret_enc, userId), code);
  if (step === null) throw new ValidationError({ code: "That code is not valid. Check the time on your device." });
  const { codes, stmts } = await storeRecoveryCodes(db, userId);
  await db.batch([
    db
      .prepare("UPDATE users SET mfa_enabled = 1, totp_last_step = ?, updated_at = ? WHERE id = ?")
      .bind(step, nowIso(), userId),
    // This session proved the second factor; the user's other sessions must pass it at their next request.
    db
      .prepare("UPDATE sessions SET mfa_passed = CASE WHEN id = ? THEN 1 ELSE 0 END WHERE user_id = ?")
      .bind(sessionId, userId),
    ...stmts,
  ]);
  await audit(db, { actorId: userId, action: "auth.mfa_enabled", entityType: "user", entityId: userId });
  return codes;
}

/**
 * Checks a TOTP code (each step usable once) or an unused recovery code. On success marks the session as having
 * passed the second factor.
 */
export async function verifySecondFactor(
  db: D1Database,
  key: string | undefined,
  userId: number,
  code: string,
  sessionId: string,
): Promise<{ ok: boolean; usedRecovery: boolean }> {
  const r = await row(db, userId);
  if (!r?.totp_secret_enc || r.mfa_enabled !== 1 || !isValidEncKey(key)) return { ok: false, usedRecovery: false };
  const trimmed = code.trim();
  let ok = false;
  let usedRecovery = false;
  if (/^\d{6}$/.test(trimmed.replace(/\s/g, ""))) {
    const step = await verifyTotp(
      await decryptSecret(key, r.totp_secret_enc, userId),
      trimmed,
      Date.now(),
      r.totp_last_step,
    );
    if (step !== null) {
      // Conditional update: two concurrent requests with the same code cannot both succeed.
      const res = await db
        .prepare("UPDATE users SET totp_last_step = ? WHERE id = ? AND (totp_last_step IS NULL OR totp_last_step < ?)")
        .bind(step, userId, step)
        .run();
      ok = res.meta.changes === 1;
    }
  } else if (normalizeRecoveryCode(trimmed).length === 12) {
    const res = await db
      .prepare("UPDATE mfa_recovery_codes SET used_at = ? WHERE user_id = ? AND code_hash = ? AND used_at IS NULL")
      .bind(nowIso(), userId, await sha256Hex(normalizeRecoveryCode(trimmed)))
      .run();
    ok = usedRecovery = res.meta.changes === 1;
  }
  if (ok)
    await db.prepare("UPDATE sessions SET mfa_passed = 1 WHERE id = ? AND user_id = ?").bind(sessionId, userId).run();
  return { ok, usedRecovery };
}

export async function regenerateRecoveryCodes(db: D1Database, userId: number): Promise<string[]> {
  const r = await row(db, userId);
  if (r?.mfa_enabled !== 1) throw new WorkflowError("Two-factor sign-in is not on.");
  const { codes, stmts } = await storeRecoveryCodes(db, userId);
  await db.batch(stmts);
  await audit(db, { actorId: userId, action: "auth.mfa_recovery_regenerated", entityType: "user", entityId: userId });
  return codes;
}

/** Turns MFA off (by the user after re-authenticating, or by an administrator for a locked-out user). */
export async function disableMfa(db: D1Database, userId: number, actorId: number) {
  await db.batch([
    db
      .prepare(
        "UPDATE users SET mfa_enabled = 0, totp_secret_enc = NULL, totp_last_step = NULL, updated_at = ? WHERE id = ?",
      )
      .bind(nowIso(), userId),
    db.prepare("DELETE FROM mfa_recovery_codes WHERE user_id = ?").bind(userId),
  ]);
  await audit(db, {
    actorId,
    action: actorId === userId ? "auth.mfa_disabled" : "auth.mfa_reset",
    entityType: "user",
    entityId: userId,
  });
}
