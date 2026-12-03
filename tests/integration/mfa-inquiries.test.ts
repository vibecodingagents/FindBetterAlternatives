import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { actors } from "../helpers/fixtures";
import { createSession, validateSession } from "~/lib/auth/session";
import {
  beginEnrollment,
  confirmEnrollment,
  disableMfa,
  mfaStatus,
  regenerateRecoveryCodes,
  verifySecondFactor,
} from "~/lib/auth/mfa";
import { base32Decode, hotp, stepAt } from "~/lib/auth/totp";
import { toBase64Url } from "~/lib/auth/crypto";
import { ForbiddenError } from "~/lib/auth/permissions";
import { ValidationError, WorkflowError } from "~/lib/errors";
import {
  checkFormToken,
  deleteInquiry,
  formToken,
  getInquiry,
  listInquiries,
  saveInquiry,
  spamScore,
  updateInquiry,
} from "~/lib/inquiries";
import { parseBlocks } from "~/lib/blocks";

const KEY = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
let t: TestDb;
let a: Awaited<ReturnType<typeof actors>>;
beforeAll(async () => {
  t = await createTestDb();
  a = await actors(t.db);
});
afterAll(async () => {
  await t.dispose();
});

const codeAt = async (secretB32: string, ms: number) => hotp(base32Decode(secretB32), stepAt(ms));

describe("two-factor sign-in", () => {
  it("is unavailable without a valid encryption key", async () => {
    await expect(beginEnrollment(t.db, undefined, a.editor.id)).rejects.toBeInstanceOf(WorkflowError);
    await expect(beginEnrollment(t.db, "too-short", a.editor.id)).rejects.toBeInstanceOf(WorkflowError);
  });

  it("enrolls, gates sessions until the second factor, and blocks code reuse", async () => {
    const uid = a.admin.id;
    const s1 = await createSession(t.db, uid, {});
    const s2 = await createSession(t.db, uid, {});
    const { secret } = await beginEnrollment(t.db, KEY, uid);
    const stored = await t.db
      .prepare("SELECT totp_secret_enc FROM users WHERE id = ?")
      .bind(uid)
      .first<{ totp_secret_enc: string }>();
    expect(stored?.totp_secret_enc).toMatch(/^v1\./);
    expect(stored?.totp_secret_enc).not.toContain(secret);
    expect((await mfaStatus(t.db, uid)).pending).toBe(true);

    await expect(confirmEnrollment(t.db, KEY, uid, "000000", s1.id)).rejects.toBeInstanceOf(ValidationError);
    const now = Date.now();
    const codes = await confirmEnrollment(t.db, KEY, uid, await codeAt(secret, now), s1.id);
    expect(codes).toHaveLength(10);
    expect(await mfaStatus(t.db, uid)).toMatchObject({ enabled: true, recoveryLeft: 10 });

    // The enrolling session passed; other sessions must pass the second factor.
    expect((await validateSession(t.db, s1.token))?.mfaPending).toBe(false);
    expect((await validateSession(t.db, s2.token))?.mfaPending).toBe(true);
    // A new password-only session is pending too.
    const s3 = await createSession(t.db, uid, {});
    expect((await validateSession(t.db, s3.token))?.mfaPending).toBe(true);

    // The code used for enrollment cannot be replayed; the next step's code works once.
    expect((await verifySecondFactor(t.db, KEY, uid, await codeAt(secret, now), s3.id)).ok).toBe(false);
    const next = await codeAt(secret, now + 30_000);
    expect((await verifySecondFactor(t.db, KEY, uid, next, s3.id)).ok).toBe(true);
    expect((await validateSession(t.db, s3.token))?.mfaPending).toBe(false);
    expect((await verifySecondFactor(t.db, KEY, uid, next, s2.id)).ok).toBe(false);

    // Recovery codes work once each, with any formatting.
    const r = await verifySecondFactor(t.db, KEY, uid, (codes[0] ?? "").toUpperCase(), s2.id);
    expect(r).toEqual({ ok: true, usedRecovery: true });
    expect((await verifySecondFactor(t.db, KEY, uid, codes[0] ?? "", s2.id)).ok).toBe(false);
    expect((await mfaStatus(t.db, uid)).recoveryLeft).toBe(9);
    const fresh = await regenerateRecoveryCodes(t.db, uid);
    expect((await verifySecondFactor(t.db, KEY, uid, codes[1] ?? "", s2.id)).ok).toBe(false);
    expect((await mfaStatus(t.db, uid)).recoveryLeft).toBe(10);
    expect(fresh[0]).not.toBe(codes[0]);

    await expect(beginEnrollment(t.db, KEY, uid)).rejects.toBeInstanceOf(WorkflowError);
    await disableMfa(t.db, uid, a.admin.id);
    expect(await mfaStatus(t.db, uid)).toMatchObject({ enabled: false, pending: false, recoveryLeft: 0 });
    expect((await validateSession(t.db, s2.token))?.mfaPending).toBe(false);
    const audit = await t.db
      .prepare("SELECT action FROM audit_logs WHERE entity_id = ? AND action LIKE 'auth.mfa%' ORDER BY id")
      .bind(uid)
      .all<{ action: string }>();
    expect(audit.results.map((x) => x.action)).toEqual([
      "auth.mfa_enabled",
      "auth.mfa_recovery_regenerated",
      "auth.mfa_disabled",
    ]);
  });
});

describe("inquiries", () => {
  it("signs render timestamps and rejects fast, stale or forged tokens", async () => {
    const t0 = 1_800_000_000_000;
    const token = await formToken("secret", t0);
    expect(await checkFormToken("secret", token, t0 + 10_000)).toBe("ok");
    expect(await checkFormToken("secret", token, t0 + 1_000)).toBe("too_fast");
    expect(await checkFormToken("secret", token, t0 + 25 * 3600_000)).toBe("expired");
    expect(await checkFormToken("other", token, t0 + 10_000)).toBe("invalid");
    const forged = token.replace(/^\d+/, String(t0 - 60_000));
    expect(await checkFormToken("secret", forged, t0 + 10_000)).toBe("invalid");
    expect(await checkFormToken("secret", "", t0)).toBe("invalid");
  });

  it("validates, files link-heavy messages as spam and supports triage and deletion", async () => {
    const base = {
      kind: "submission",
      name: "Ada",
      email: "ada@example.test",
      subjectUrl: "https://tool.example.com",
      message: "Please consider listing our tool.",
    };
    await expect(saveInquiry(t.db, { ...base, email: "nope" })).rejects.toBeInstanceOf(ValidationError);
    await expect(saveInquiry(t.db, { ...base, kind: "other" })).rejects.toBeInstanceOf(ValidationError);
    await expect(saveInquiry(t.db, { ...base, subjectUrl: "javascript:alert(1)" })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(saveInquiry(t.db, { ...base, message: "hi" })).rejects.toBeInstanceOf(ValidationError);
    const id = await saveInquiry(t.db, base);
    const spamMsg = "Buy now https://a.example https://b.example https://c.example https://d.example";
    expect(spamScore(spamMsg)).toBeGreaterThanOrEqual(0.5);
    const spamId = await saveInquiry(t.db, { ...base, message: spamMsg });

    const inbox = await listInquiries(t.db, a.editor, "new");
    expect(inbox.rows.map((r) => r.id)).toEqual([id]);
    expect(inbox.counts).toMatchObject({ new: 1, spam: 1 });
    expect((await listInquiries(t.db, a.editor, "spam")).rows.map((r) => r.id)).toEqual([spamId]);

    // Contact details are personal data: read-only viewers cannot see them.
    await expect(listInquiries(t.db, a.viewer, "new")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getInquiry(t.db, a.viewer, id)).rejects.toBeInstanceOf(ForbiddenError);

    await updateInquiry(t.db, a.monetization, id, { status: "resolved", note: "Replied by email." });
    expect(await getInquiry(t.db, a.admin, id)).toMatchObject({
      status: "resolved",
      internal_note: "Replied by email.",
      handled_by: a.monetization.id,
    });
    await expect(updateInquiry(t.db, a.editor, id, { status: "bogus", note: "" })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await deleteInquiry(t.db, a.editor, spamId);
    expect(await getInquiry(t.db, a.admin, spamId)).toBeNull();
  });

  it("is available as a CMS block", () => {
    const ok = parseBlocks(JSON.stringify([{ type: "inquiry_form", kind: "advertising", title: "Advertise with us" }]));
    expect(ok.ok).toBe(true);
    expect(parseBlocks(JSON.stringify([{ type: "inquiry_form", kind: "hack" }])).ok).toBe(false);
  });
});
