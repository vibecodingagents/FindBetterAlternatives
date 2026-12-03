import { auditStatement } from "./audit";
import { hashPassword, validatePasswordStrength } from "./auth/password";
import { isRole, type Role } from "./auth/permissions";
import { revokeUserSessions } from "./auth/session";
import { nowIso } from "./time";
import { ValidationError } from "./errors";

export interface UserRow {
  id: number;
  email: string;
  display_name: string;
  role: Role;
  is_active: number;
  mfa_enabled: number;
  last_login_at: string | null;
  created_at: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function listUsers(db: D1Database): Promise<UserRow[]> {
  return (
    await db
      .prepare(
        "SELECT id, email, display_name, role, is_active, mfa_enabled, last_login_at, created_at FROM users ORDER BY email",
      )
      .all<UserRow>()
  ).results;
}

export async function getUser(db: D1Database, id: number): Promise<UserRow | null> {
  return db
    .prepare(
      "SELECT id, email, display_name, role, is_active, mfa_enabled, last_login_at, created_at FROM users WHERE id = ?",
    )
    .bind(id)
    .first<UserRow>();
}

export async function createUser(
  db: D1Database,
  input: { email: string; displayName: string; role: string; password: string },
  actorId: number | null,
): Promise<number> {
  const errors: Record<string, string> = {};
  const email = input.email.trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 254) errors["email"] = "Enter a valid email address.";
  const displayName = input.displayName.trim();
  if (!displayName || displayName.length > 100) errors["display_name"] = "Enter a name (max 100 characters).";
  if (!isRole(input.role)) errors["role"] = "Choose a role.";
  const pwError = validatePasswordStrength(input.password);
  if (pwError) errors["password"] = pwError;
  if (Object.keys(errors).length) throw new ValidationError(errors);
  const exists = await db.prepare("SELECT 1 FROM users WHERE email = ?").bind(email).first();
  if (exists) throw new ValidationError({ email: "A user with this email already exists." });

  const now = nowIso();
  const res = await db
    .prepare(
      "INSERT INTO users (email, display_name, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(email, displayName, await hashPassword(input.password), input.role, now, now)
    .run();
  const id = Number(res.meta.last_row_id);
  await auditStatement(db, {
    actorId,
    action: "user.create",
    entityType: "user",
    entityId: id,
    summary: `${email} as ${input.role}`,
  }).run();
  return id;
}

export async function updateUser(
  db: D1Database,
  id: number,
  input: { displayName: string; role: string; isActive: boolean },
  actorId: number,
): Promise<void> {
  const errors: Record<string, string> = {};
  if (!input.displayName.trim()) errors["display_name"] = "Enter a name.";
  if (!isRole(input.role)) errors["role"] = "Choose a role.";
  if (id === actorId && (input.role !== "admin" || !input.isActive))
    errors["role"] = "You cannot demote or deactivate your own account.";
  if (Object.keys(errors).length) throw new ValidationError(errors);
  await db.batch([
    db
      .prepare("UPDATE users SET display_name = ?, role = ?, is_active = ?, updated_at = ? WHERE id = ?")
      .bind(input.displayName.trim(), input.role, input.isActive ? 1 : 0, nowIso(), id),
    auditStatement(db, {
      actorId,
      action: "user.update",
      entityType: "user",
      entityId: id,
      summary: `role=${input.role} active=${input.isActive}`,
    }),
  ]);
  // Role or status changes take effect immediately: existing sessions are revoked.
  await revokeUserSessions(db, id);
}

export async function setUserPassword(
  db: D1Database,
  id: number,
  password: string,
  actorId: number,
  keepSessionId?: string,
): Promise<void> {
  const pwError = validatePasswordStrength(password);
  if (pwError) throw new ValidationError({ password: pwError });
  await db.batch([
    db
      .prepare(
        "UPDATE users SET password_hash = ?, failed_logins = 0, locked_until = NULL, updated_at = ? WHERE id = ?",
      )
      .bind(await hashPassword(password), nowIso(), id),
    auditStatement(db, { actorId, action: "user.password", entityType: "user", entityId: id }),
  ]);
  await revokeUserSessions(db, id, keepSessionId);
}
