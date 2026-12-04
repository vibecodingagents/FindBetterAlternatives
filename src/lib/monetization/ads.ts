import { assertCan } from "../auth/permissions";
import { auditStatement } from "../audit";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import { nowIso } from "../time";
import type { Actor } from "../content/store";

/**
 * Google AdSense configuration (MONETIZATION.md §A). Nothing is loaded until ads are enabled, a real publisher ID
 * has been entered, the slot is enabled with its own slot ID, and the visitor has accepted advertising cookies.
 * Publisher and slot IDs are never invented: they are empty until an administrator enters them.
 */
export const AD_PLACEMENTS = {
  software_sidebar: "Software profile sidebar",
  list_inline: "Below category listings",
  article_inline: "Below guide and page content",
  alternatives_inline: "Alternatives list (after the 3rd alternative)",
} as const;
export type AdPlacement = keyof typeof AD_PLACEMENTS;
/** Site information pages (template "page") that never show AdSense, whatever the slot settings. */
export const NO_AD_PAGES: readonly string[] = ["about", "privacy", "contact"];

/** Whether a CMS page may show the "Below guide and page content" ad slot. */
export function pageAllowsAds(page: { template: string; slug: string }): boolean {
  if (page.template === "home" || page.template === "sponsored") return false;
  return !(page.template === "page" && NO_AD_PAGES.includes(page.slug));
}

export const AD_FORMATS = ["auto", "rectangle", "horizontal", "vertical"] as const;

export const PUBLISHER_RE = /^ca-pub-\d{16}$/;
export const CONSENT_COOKIE = "fba_consent";

export interface AdsenseSettings {
  enabled: boolean;
  publisherId: string;
  /**
   * Visitors in the EEA, UK and Switzerland get Google's certified consent message (AdSense "Privacy & messaging")
   * instead of the site's own banner. On unless an administrator switches it off.
   */
  googleConsent: boolean;
}

export interface AdSlot {
  id: number;
  placement_key: AdPlacement;
  label: string;
  enabled: number;
  publisher_slot_id: string | null;
  ad_format: string;
  reserved_min_height: number;
  updated_at: string;
}

export async function getAdsense(db: D1Database): Promise<AdsenseSettings & { version: number | null }> {
  const row = await db
    .prepare("SELECT value, version FROM site_settings WHERE key = 'adsense'")
    .first<{ value: string; version: number }>();
  try {
    const v = JSON.parse(row?.value ?? "{}") as Partial<AdsenseSettings>;
    const publisherId = typeof v.publisherId === "string" && PUBLISHER_RE.test(v.publisherId) ? v.publisherId : "";
    return {
      enabled: v.enabled === true && !!publisherId,
      publisherId,
      googleConsent: v.googleConsent !== false,
      version: row?.version ?? null,
    };
  } catch {
    return { enabled: false, publisherId: "", googleConsent: true, version: row?.version ?? null };
  }
}

export async function saveAdsense(
  db: D1Database,
  input: { enabled: boolean; publisherId: string; googleConsent?: boolean },
  expectedVersion: number | null,
  actor: Actor,
) {
  assertCan(actor.role, "monetization.manage");
  const pub = input.publisherId.trim();
  if (pub && !PUBLISHER_RE.test(pub))
    throw new ValidationError({
      publisher_id: "Use the publisher ID from your AdSense account, e.g. ca-pub-0000000000000000.",
    });
  if (input.enabled && !pub)
    throw new ValidationError({ publisher_id: "Ads cannot be enabled without a publisher ID." });
  const now = nowIso();
  const json = JSON.stringify({
    enabled: input.enabled,
    publisherId: pub,
    googleConsent: input.googleConsent !== false,
  });
  const stmt =
    expectedVersion === null
      ? db
          .prepare(
            "INSERT INTO site_settings (key, value, version, updated_by, updated_at) VALUES ('adsense', ?, 1, ?, ?)",
          )
          .bind(json, actor.id, now)
      : db
          .prepare(
            "UPDATE site_settings SET value = ?, version = version + 1, updated_by = ?, updated_at = ? WHERE key = 'adsense' AND version = ?",
          )
          .bind(json, actor.id, now, expectedVersion);
  try {
    await db.batch([
      stmt,
      db.prepare("INSERT INTO write_guards (ok) VALUES (changes())"),
      auditStatement(db, {
        actorId: actor.id,
        action: "adsense.update",
        entityType: "settings",
        summary: `enabled=${input.enabled} googleConsent=${input.googleConsent !== false}`,
      }),
      db.prepare("DELETE FROM write_guards"),
    ]);
  } catch (e) {
    if (e instanceof Error && /CHECK constraint failed|UNIQUE constraint failed: site_settings/.test(e.message))
      throw new ConflictError();
    throw e;
  }
}

export async function listAdSlots(db: D1Database): Promise<AdSlot[]> {
  const rows = (await db.prepare("SELECT * FROM ad_slots").all<AdSlot>()).results;
  // Every known placement is listed, even before it has been configured.
  return (Object.keys(AD_PLACEMENTS) as AdPlacement[]).map(
    (k) =>
      rows.find((r) => r.placement_key === k) ?? {
        id: 0,
        placement_key: k,
        label: AD_PLACEMENTS[k],
        enabled: 0,
        publisher_slot_id: null,
        ad_format: "auto",
        reserved_min_height: 250,
        updated_at: "",
      },
  );
}

export async function saveAdSlot(
  db: D1Database,
  input: { placement: string; enabled: boolean; slotId: string; format: string; minHeight: number | null },
  actor: Actor,
) {
  assertCan(actor.role, "monetization.manage");
  if (!(input.placement in AD_PLACEMENTS)) throw new NotFoundError("Unknown ad placement.");
  const e: Record<string, string> = {};
  if (input.slotId && !/^\d{6,20}$/.test(input.slotId))
    e["slot_id"] = "The ad slot ID is the number from your AdSense ad unit.";
  if (input.enabled && !input.slotId) e["slot_id"] = "Enter the ad unit's slot ID before enabling it.";
  if (!(AD_FORMATS as readonly string[]).includes(input.format)) e["format"] = "Choose a format.";
  const h = input.minHeight ?? 250;
  if (h < 50 || h > 800) e["min_height"] = "Reserved height must be between 50 and 800 pixels.";
  if (Object.keys(e).length) throw new ValidationError(e);
  const key = input.placement as AdPlacement;
  await db.batch([
    db
      .prepare(
        `INSERT INTO ad_slots (placement_key, label, enabled, publisher_slot_id, ad_format, reserved_min_height, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(placement_key) DO UPDATE SET enabled = excluded.enabled, publisher_slot_id = excluded.publisher_slot_id,
           ad_format = excluded.ad_format, reserved_min_height = excluded.reserved_min_height,
           updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      )
      .bind(key, AD_PLACEMENTS[key], input.enabled ? 1 : 0, input.slotId || null, input.format, h, actor.id, nowIso()),
    auditStatement(db, {
      actorId: actor.id,
      action: "adslot.update",
      entityType: "ad_slot",
      summary: `${key} enabled=${input.enabled}`,
    }),
  ]);
}

export type AdsContext = Awaited<ReturnType<typeof adsForRequest>>;

/**
 * Memoizes the ads context for the current request so the layout and every slot share one lookup. The visitor's
 * region is set by middleware; if it is missing, the stricter EEA/UK/Swiss handling applies.
 */
export function adsContext(locals: App.Locals, db: D1Database, consent: string | undefined): Promise<AdsContext> {
  locals.ads ??= adsForRequest(db, consent, locals.consentRegion ?? true);
  return locals.ads;
}

/**
 * What a public page may render: only enabled, configured slots, and only when ads are on and consent was given.
 *   cmp "google": EEA/UK/Swiss visitor and Google's consent message is on. The AdSense and consent-message scripts
 *                 load, and Google's certified message asks for consent (IAB TCF) before ads are personalized.
 *   cmp "site":   everyone else. Ads load only after "Accept" in the site's own banner, and are non-personalized.
 */
export async function adsForRequest(db: D1Database, consent: string | undefined, consentRegion = false) {
  const settings = await getAdsense(db);
  const cmp: "google" | "site" = settings.googleConsent && consentRegion ? "google" : "site";
  if (!settings.enabled)
    return { configured: false, active: false, cmp, publisherId: "", slots: new Map<AdPlacement, AdSlot>() };
  const slots = new Map<AdPlacement, AdSlot>();
  for (const s of await listAdSlots(db)) if (s.enabled && s.publisher_slot_id) slots.set(s.placement_key, s);
  const configured = slots.size > 0;
  const active = configured && (cmp === "google" || consent === "granted");
  return { configured, active, cmp, publisherId: settings.publisherId, slots };
}

export function adsTxt(settings: AdsenseSettings): string {
  // f08c47fec0942fa0 is Google's published certification authority ID for ads.txt entries. The line is served as
  // soon as a valid publisher ID is saved (even before ads are switched on) so AdSense site review can verify it.
  return PUBLISHER_RE.test(settings.publisherId)
    ? `google.com, ${settings.publisherId.replace("ca-", "")}, DIRECT, f08c47fec0942fa0\n`
    : "";
}
