import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { actors } from "../helpers/fixtures";
import { getAnalytics, saveAnalytics } from "~/lib/analytics";
import { ForbiddenError } from "~/lib/auth/permissions";
import { ConflictError, ValidationError } from "~/lib/errors";

let t: TestDb;
let a: Awaited<ReturnType<typeof actors>>;
beforeAll(async () => {
  t = await createTestDb();
  a = await actors(t.db);
});
afterAll(async () => {
  await t.dispose();
});

describe("analytics settings", () => {
  it("uses valid deployment defaults until admin saves settings", async () => {
    expect(await getAnalytics(t.db, { GA4_ID: "G-ZKK56GJH8X", GTM_ID: "GTM-PNXJJX3L" })).toEqual({
      enabled: true,
      ga4Id: "G-ZKK56GJH8X",
      gtmId: "GTM-PNXJJX3L",
      version: null,
      source: "deployment",
    });
    expect(await getAnalytics(t.db, { GA4_ID: "", GTM_ID: "" })).toMatchObject({ enabled: false, source: "none" });
    expect(await getAnalytics(t.db, { GA4_ID: "bogus" })).toMatchObject({ enabled: false, ga4Id: "" });
  });

  it("is off until a valid ID is saved and switched on", async () => {
    expect(await getAnalytics(t.db)).toEqual({ enabled: false, ga4Id: "", gtmId: "", version: null, source: "none" });
    await expect(saveAnalytics(t.db, { enabled: true, ga4Id: "", gtmId: "" }, null, a.admin)).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(
      saveAnalytics(t.db, { enabled: true, ga4Id: "UA-12345-1", gtmId: "" }, null, a.admin),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      saveAnalytics(t.db, { enabled: true, ga4Id: "", gtmId: "GTM-<script>" }, null, a.admin),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("saves GA4 and GTM IDs (normalized), with role checks and optimistic locking", async () => {
    await expect(
      saveAnalytics(t.db, { enabled: true, ga4Id: "G-TEST123456", gtmId: "" }, null, a.editor),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      saveAnalytics(t.db, { enabled: true, ga4Id: "G-TEST123456", gtmId: "" }, null, a.monetization),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await saveAnalytics(t.db, { enabled: true, ga4Id: " g-test123456 ", gtmId: "gtm-test12" }, null, a.admin);
    const s = await getAnalytics(t.db);
    expect(s).toMatchObject({ enabled: true, ga4Id: "G-TEST123456", gtmId: "GTM-TEST12", version: 1 });
    await expect(saveAnalytics(t.db, { enabled: false, ga4Id: "", gtmId: "" }, 0, a.admin)).rejects.toBeInstanceOf(
      ConflictError,
    );
    await expect(saveAnalytics(t.db, { enabled: false, ga4Id: "", gtmId: "" }, null, a.admin)).rejects.toBeInstanceOf(
      ConflictError,
    );
    await saveAnalytics(t.db, { enabled: false, ga4Id: "G-TEST123456", gtmId: "" }, 1, a.admin);
    expect(await getAnalytics(t.db)).toMatchObject({ enabled: false, ga4Id: "G-TEST123456", gtmId: "" });
    // Once saved in admin, the admin choice wins over deployment defaults (here: switched off).
    expect(await getAnalytics(t.db, { GA4_ID: "G-ZKK56GJH8X" })).toMatchObject({ enabled: false, source: "admin" });
    const audit = await t.db
      .prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'analytics.update'")
      .first<{ n: number }>();
    expect(audit?.n).toBe(2);
  });

  it("ignores a tampered stored value", async () => {
    await t.db
      .prepare("UPDATE site_settings SET value = ? WHERE key = 'analytics'")
      .bind(JSON.stringify({ enabled: true, ga4Id: 'G-1"><script>', gtmId: "nope" }))
      .run();
    expect(await getAnalytics(t.db)).toMatchObject({ enabled: false, ga4Id: "", gtmId: "" });
  });
});
