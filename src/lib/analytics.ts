import { assertCan } from "./auth/permissions";
import { auditStatement } from "./audit";
import { ConflictError, ValidationError } from "./errors";
import { nowIso } from "./time";
import type { Actor } from "./content/store";

/**
 * Google Analytics 4 and Google Tag Manager. Both are optional, are configured in admin (never hard-coded), and load
 * only on public pages for visitors who accepted analytics cookies. IDs are empty until an administrator enters the
 * real ones from the owner's Google accounts.
 */
export const GA4_RE = /^G-[A-Z0-9]{6,12}$/;
export const GTM_RE = /^GTM-[A-Z0-9]{4,10}$/;

export interface AnalyticsSettings {
  enabled: boolean;
  ga4Id: string;
  gtmId: string;
}

/** Effective settings: switched on only with at least one valid ID; invalid stored IDs are ignored. */
export async function getAnalytics(db: D1Database): Promise<AnalyticsSettings & { version: number | null }> {
  const row = await db
    .prepare("SELECT value, version FROM site_settings WHERE key = 'analytics'")
    .first<{ value: string; version: number }>();
  let v: Partial<AnalyticsSettings> = {};
  try {
    v = JSON.parse(row?.value ?? "{}") as Partial<AnalyticsSettings>;
  } catch {
    /* treat as unset */
  }
  const ga4Id = typeof v.ga4Id === "string" && GA4_RE.test(v.ga4Id) ? v.ga4Id : "";
  const gtmId = typeof v.gtmId === "string" && GTM_RE.test(v.gtmId) ? v.gtmId : "";
  return { enabled: v.enabled === true && !!(ga4Id || gtmId), ga4Id, gtmId, version: row?.version ?? null };
}

/** Per-request memo so the middleware, layout and banner share one lookup. */
export function analyticsSettings(locals: App.Locals, db: D1Database) {
  locals.analytics ??= getAnalytics(db);
  return locals.analytics;
}

export async function saveAnalytics(
  db: D1Database,
  input: { enabled: boolean; ga4Id: string; gtmId: string },
  expectedVersion: number | null,
  actor: Actor,
) {
  assertCan(actor.role, "settings.manage");
  const ga4Id = input.ga4Id.trim().toUpperCase();
  const gtmId = input.gtmId.trim().toUpperCase();
  const e: Record<string, string> = {};
  if (ga4Id && !GA4_RE.test(ga4Id))
    e["ga4_id"] = "Use the Measurement ID from GA4 (Admin → Data streams), e.g. G-ABC123DEF4.";
  if (gtmId && !GTM_RE.test(gtmId)) e["gtm_id"] = "Use the Container ID from Tag Manager, e.g. GTM-AB12CD3.";
  if (input.enabled && !ga4Id && !gtmId && !e["ga4_id"] && !e["gtm_id"])
    e["ga4_id"] = "Enter a GA4 Measurement ID or a Tag Manager Container ID before switching analytics on.";
  if (Object.keys(e).length) throw new ValidationError(e);
  const now = nowIso();
  const json = JSON.stringify({ enabled: input.enabled, ga4Id, gtmId });
  const stmt =
    expectedVersion === null
      ? db
          .prepare(
            "INSERT INTO site_settings (key, value, version, updated_by, updated_at) VALUES ('analytics', ?, 1, ?, ?)",
          )
          .bind(json, actor.id, now)
      : db
          .prepare(
            "UPDATE site_settings SET value = ?, version = version + 1, updated_by = ?, updated_at = ? WHERE key = 'analytics' AND version = ?",
          )
          .bind(json, actor.id, now, expectedVersion);
  try {
    await db.batch([
      stmt,
      db.prepare("INSERT INTO write_guards (ok) VALUES (changes())"),
      auditStatement(db, {
        actorId: actor.id,
        action: "analytics.update",
        entityType: "settings",
        summary: `enabled=${input.enabled} ga4=${ga4Id || "-"} gtm=${gtmId || "-"}`,
      }),
      db.prepare("DELETE FROM write_guards"),
    ]);
  } catch (err) {
    if (err instanceof Error && /CHECK constraint failed|UNIQUE constraint failed: site_settings/.test(err.message))
      throw new ConflictError();
    throw err;
  }
}
