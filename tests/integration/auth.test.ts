import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import {
  authenticate,
  createSession,
  revokeUserSessions,
  validateSession,
  MAX_FAILED_LOGINS,
  SESSION_IDLE_MS,
} from "~/lib/auth/session";
import { createUser, updateUser, setUserPassword } from "~/lib/users";
import { rateLimit } from "~/lib/auth/rate-limit";
import { ValidationError } from "~/lib/errors";
import { addMs } from "~/lib/time";

let t: TestDb;
let adminId: number;
const PW = "correct horse battery staple";

beforeAll(async () => {
  t = await createTestDb();
  adminId = await createUser(
    t.db,
    { email: "Admin@Example.test", displayName: "Admin", role: "admin", password: PW },
    null,
  );
});
afterAll(() => t.dispose());

describe("user management", () => {
  it("normalises email and rejects duplicates, weak passwords and unknown roles", async () => {
    await expect(
      createUser(t.db, { email: "admin@example.test", displayName: "X", role: "editor", password: PW }, adminId),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createUser(t.db, { email: "e@example.test", displayName: "E", role: "editor", password: "short" }, adminId),
    ).rejects.toThrow(/at least 12/);
    await expect(
      createUser(t.db, { email: "e@example.test", displayName: "E", role: "superuser", password: PW }, adminId),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("prevents an admin from demoting themselves", async () => {
    await expect(
      updateUser(t.db, adminId, { displayName: "A", role: "editor", isActive: true }, adminId),
    ).rejects.toThrow(/own account/);
  });
});

describe("authentication", () => {
  it("accepts the right password case-insensitively on email and rejects wrong ones", async () => {
    expect(await authenticate(t.db, "ADMIN@example.test", PW)).toEqual({ ok: true, userId: adminId });
    expect(await authenticate(t.db, "admin@example.test", "wrong password!!")).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(await authenticate(t.db, "nobody@example.test", PW)).toEqual({ ok: false, reason: "invalid" });
  });

  it("locks the account after repeated failures", async () => {
    const id = await createUser(
      t.db,
      { email: "lock@example.test", displayName: "L", role: "editor", password: PW },
      adminId,
    );
    let last;
    for (let i = 0; i < MAX_FAILED_LOGINS; i++) last = await authenticate(t.db, "lock@example.test", "nope nope nope");
    expect(last).toEqual({ ok: false, reason: "locked" });
    // Even the correct password is refused while locked.
    expect(await authenticate(t.db, "lock@example.test", PW)).toEqual({ ok: false, reason: "locked" });
    // An admin password reset clears the lock.
    await setUserPassword(t.db, id, "a brand new passphrase", adminId);
    expect((await authenticate(t.db, "lock@example.test", "a brand new passphrase")).ok).toBe(true);
  });

  it("refuses deactivated users", async () => {
    const id = await createUser(
      t.db,
      { email: "gone@example.test", displayName: "G", role: "editor", password: PW },
      adminId,
    );
    await updateUser(t.db, id, { displayName: "G", role: "editor", isActive: false }, adminId);
    expect(await authenticate(t.db, "gone@example.test", PW)).toEqual({ ok: false, reason: "inactive" });
  });
});

describe("sessions", () => {
  it("stores only a hash of the token and resolves the user", async () => {
    const s = await createSession(t.db, adminId, { userAgent: "test" });
    const stored = await t.db.prepare("SELECT id FROM sessions WHERE id = ?").bind(s.token).first();
    expect(stored).toBeNull();
    const v = await validateSession(t.db, s.token);
    expect(v?.user.role).toBe("admin");
    expect(v?.session.csrf_token).toBe(s.csrfToken);
  });

  it("expires idle sessions and rejects garbage tokens", async () => {
    const start = "2026-12-01T00:00:00.000Z";
    const s = await createSession(t.db, adminId, {}, start);
    expect(await validateSession(t.db, s.token, addMs(start, SESSION_IDLE_MS - 1000))).not.toBeNull();
    expect(await validateSession(t.db, s.token, addMs(start, 2 * SESSION_IDLE_MS + 1000))).toBeNull();
    expect(await validateSession(t.db, "not-a-token")).toBeNull();
    expect(await validateSession(t.db, undefined)).toBeNull();
  });

  it("revokes sessions when a user's role changes", async () => {
    const id = await createUser(
      t.db,
      { email: "rev@example.test", displayName: "R", role: "editor", password: PW },
      adminId,
    );
    const s = await createSession(t.db, id, {});
    await updateUser(t.db, id, { displayName: "R", role: "viewer", isActive: true }, adminId);
    expect(await validateSession(t.db, s.token)).toBeNull();
  });

  it("can revoke all other sessions", async () => {
    const a = await createSession(t.db, adminId, {});
    const b = await createSession(t.db, adminId, {});
    await revokeUserSessions(t.db, adminId, a.id);
    expect(await validateSession(t.db, a.token)).not.toBeNull();
    expect(await validateSession(t.db, b.token)).toBeNull();
  });
});

describe("rate limiting", () => {
  it("allows up to the limit within a window, then blocks, then resets", async () => {
    const now = "2026-12-03T10:00:00.000Z";
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await rateLimit(t.db, "login:test", 3, 60_000, now));
    expect(results).toEqual([true, true, true, false]);
    expect(await rateLimit(t.db, "login:test", 3, 60_000, addMs(now, 61_000))).toBe(true);
  });
});
