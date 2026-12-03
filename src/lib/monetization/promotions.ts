import { assertCan } from "../auth/permissions";
import { auditStatement } from "../audit";
import { NotFoundError, ValidationError, WorkflowError } from "../errors";
import { nowIso } from "../time";
import { safeHttpUrl } from "../validation";
import type { Actor } from "../content/store";
import { guardedBatch, MAX_SLOTS, PLACEMENTS, today, utcInput, type Placement } from "./common";
import { LIVE_PROMOTION_SQL } from "./outbound";

/**
 * Manually administered paid promotions (MONETIZATION.md §C). A campaign is public only while it is active, paid
 * (or waived) and inside its schedule; this is checked in SQL on every request, so expiry needs no deploy or cron.
 */
export const STATUSES = ["draft", "active", "paused", "ended", "archived"] as const;
export const PAID_STATUSES = ["unpaid", "invoiced", "paid", "waived", "refunded"] as const;
export const LABELS = ["Sponsored", "Advertisement"] as const;

export interface Advertiser {
  id: number;
  name: string;
  contact_email: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface Campaign {
  id: number;
  advertiser_id: number;
  advertiser_name?: string;
  software_id: number | null;
  placement: Placement;
  target_category_id: number | null;
  target_software_id: number | null;
  headline: string;
  body: string | null;
  creative_media_id: number | null;
  destination_url: string;
  disclosure_label: string;
  start_at: string;
  end_at: string;
  priority: number;
  status: (typeof STATUSES)[number];
  paid_status: (typeof PAID_STATUSES)[number];
  payment_reference: string | null;
  version: number;
  updated_at: string;
}

// ── Advertisers ──
export async function listAdvertisers(db: D1Database) {
  return (await db.prepare("SELECT * FROM advertisers ORDER BY name COLLATE NOCASE").all<Advertiser>()).results;
}

export async function saveAdvertiser(
  db: D1Database,
  id: number | null,
  input: { name: string; email: string; notes: string },
  actor: Actor,
): Promise<number> {
  assertCan(actor.role, "monetization.manage");
  const e: Record<string, string> = {};
  if (!input.name || input.name.length > 120) e["name"] = "Advertiser name is required (max 120).";
  if (input.email && (input.email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)))
    e["contact_email"] = "Enter a valid email address.";
  if (input.notes.length > 2000) e["notes"] = "Notes are limited to 2000 characters.";
  if (Object.keys(e).length) throw new ValidationError(e);
  const now = nowIso();
  if (id) {
    const res = await db.batch([
      db
        .prepare("UPDATE advertisers SET name = ?, contact_email = ?, notes = ?, updated_at = ? WHERE id = ?")
        .bind(input.name, input.email || null, input.notes || null, now, id),
      auditStatement(db, {
        actorId: actor.id,
        action: "advertiser.update",
        entityType: "advertiser",
        entityId: id,
        summary: input.name,
      }),
    ]);
    if (!res[0]?.meta.changes) throw new NotFoundError("Advertiser not found.");
    return id;
  }
  const row = await db
    .prepare(
      "INSERT INTO advertisers (name, contact_email, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?) RETURNING id",
    )
    .bind(input.name, input.email || null, input.notes || null, now, now)
    .first<{ id: number }>();
  if (!row) throw new Error("Advertiser was not created.");
  await auditStatement(db, {
    actorId: actor.id,
    action: "advertiser.create",
    entityType: "advertiser",
    entityId: row.id,
    summary: input.name,
  }).run();
  return row.id;
}

// ── Campaigns ──
export interface CampaignInput {
  advertiserId: number | null;
  softwareId: number | null;
  placement: string;
  targetCategoryId: number | null;
  targetSoftwareId: number | null;
  headline: string;
  body: string;
  creativeMediaId: number | null;
  destinationUrl: string;
  disclosureLabel: string;
  startAt: string;
  endAt: string;
  priority: number | null;
  paidStatus: string;
  paymentReference: string;
}

function validateCampaign(i: CampaignInput) {
  const e: Record<string, string> = {};
  if (!i.advertiserId) e["advertiser_id"] = "Choose the advertiser.";
  if (!(PLACEMENTS as readonly string[]).includes(i.placement)) e["placement"] = "Choose a placement.";
  if (i.placement === "category_feature" && !i.targetCategoryId) e["target_category_id"] = "Choose the category page.";
  if (i.placement === "sponsored_alternative" && !i.targetSoftwareId)
    e["target_software_id"] = "Choose the product whose alternatives page shows this card.";
  if (!i.headline || i.headline.length > 90) e["headline"] = "Headline is required (max 90 characters).";
  if (i.body.length > 300) e["body"] = "Keep the text under 300 characters.";
  const url = safeHttpUrl(i.destinationUrl);
  if (!url || !url.startsWith("https://")) e["destination_url"] = "Enter an https:// destination.";
  if (!(LABELS as readonly string[]).includes(i.disclosureLabel))
    e["disclosure_label"] = "Choose Sponsored or Advertisement.";
  const start = utcInput(i.startAt);
  const end = utcInput(i.endAt);
  if (!start) e["start_at"] = "Enter the start (UTC).";
  if (!end) e["end_at"] = "Enter the end (UTC).";
  if (start && end && end <= start) e["end_at"] = "The end must be after the start.";
  if (!(PAID_STATUSES as readonly string[]).includes(i.paidStatus)) e["paid_status"] = "Choose a payment status.";
  if (i.paymentReference.length > 200) e["payment_reference"] = "Max 200 characters.";
  if (Object.keys(e).length) throw new ValidationError(e);
  return {
    advertiser_id: i.advertiserId,
    software_id: i.softwareId,
    placement: i.placement,
    target_category_id: i.placement === "category_feature" ? i.targetCategoryId : null,
    target_software_id: i.placement === "sponsored_alternative" ? i.targetSoftwareId : null,
    headline: i.headline,
    body: i.body || null,
    creative_media_id: i.creativeMediaId,
    destination_url: url,
    disclosure_label: i.disclosureLabel,
    start_at: start,
    end_at: end,
    priority: i.priority ?? 0,
    paid_status: i.paidStatus,
    payment_reference: i.paymentReference || null,
  };
}

export async function listCampaigns(db: D1Database): Promise<Campaign[]> {
  return (
    await db
      .prepare(
        `SELECT p.*, a.name AS advertiser_name FROM promotion_campaigns p JOIN advertisers a ON a.id = p.advertiser_id
         WHERE p.deleted_at IS NULL ORDER BY p.end_at DESC LIMIT 500`,
      )
      .all<Campaign>()
  ).results;
}

export async function getCampaign(db: D1Database, id: number) {
  return db.prepare("SELECT * FROM promotion_campaigns WHERE id = ? AND deleted_at IS NULL").bind(id).first<Campaign>();
}

export async function createCampaign(db: D1Database, i: CampaignInput, actor: Actor): Promise<number> {
  assertCan(actor.role, "monetization.manage");
  const v = validateCampaign(i);
  const now = nowIso();
  const cols = { ...v, status: "draft", created_by: actor.id, updated_by: actor.id, created_at: now, updated_at: now };
  const names = Object.keys(cols);
  const row = await db
    .prepare(
      `INSERT INTO promotion_campaigns (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")}) RETURNING id`,
    )
    .bind(...names.map((n) => (cols as Record<string, string | number | null>)[n] ?? null))
    .first<{ id: number }>();
  if (!row) throw new Error("Campaign was not created.");
  await auditStatement(db, {
    actorId: actor.id,
    action: "promotion.create",
    entityType: "promotion",
    entityId: row.id,
    summary: i.headline,
  }).run();
  return row.id;
}

/** Edits keep the status; for an active campaign the slot capacity is re-checked against the new dates. */
export async function updateCampaign(db: D1Database, id: number, version: number, i: CampaignInput, actor: Actor) {
  assertCan(actor.role, "monetization.manage");
  const v = validateCampaign(i);
  const current = await getCampaign(db, id);
  if (!current) throw new NotFoundError("Campaign not found.");
  if (current.status === "active") await assertCapacity(db, { ...current, ...v } as Campaign, id);
  const now = nowIso();
  const names = Object.keys(v);
  await guardedBatch(db, [
    db
      .prepare(
        `UPDATE promotion_campaigns SET ${names.map((n) => `${n} = ?`).join(", ")}, version = version + 1, updated_by = ?, updated_at = ?
         WHERE id = ? AND version = ? AND deleted_at IS NULL`,
      )
      .bind(...names.map((n) => (v as Record<string, string | number | null>)[n] ?? null), actor.id, now, id, version),
    db.prepare("INSERT INTO write_guards (ok) VALUES (changes())"),
    auditStatement(
      db,
      { actorId: actor.id, action: "promotion.update", entityType: "promotion", entityId: id, summary: i.headline },
      now,
    ),
    db.prepare("DELETE FROM write_guards"),
  ]);
}

/** Refuses to schedule more overlapping active campaigns for one placement/target than it has slots. */
async function assertCapacity(
  db: D1Database,
  c: Pick<Campaign, "placement" | "target_category_id" | "target_software_id" | "start_at" | "end_at">,
  excludeId: number,
) {
  const overlap = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM promotion_campaigns
       WHERE id <> ? AND deleted_at IS NULL AND status = 'active' AND placement = ?
         AND coalesce(target_category_id, 0) = ? AND coalesce(target_software_id, 0) = ?
         AND start_at < ? AND end_at > ?`,
    )
    .bind(excludeId, c.placement, c.target_category_id ?? 0, c.target_software_id ?? 0, c.end_at, c.start_at)
    .first<{ n: number }>();
  const max = MAX_SLOTS[c.placement];
  if ((overlap?.n ?? 0) >= max)
    throw new WorkflowError(`This placement has ${max} slot(s) and they are already booked for an overlapping period.`);
}

export async function setCampaignStatus(
  db: D1Database,
  id: number,
  version: number,
  status: (typeof STATUSES)[number],
  actor: Actor,
) {
  assertCan(actor.role, "monetization.manage");
  if (!(STATUSES as readonly string[]).includes(status)) throw new WorkflowError("Unknown status.");
  const c = await getCampaign(db, id);
  if (!c) throw new NotFoundError("Campaign not found.");
  if (status === "active") {
    if (c.end_at <= nowIso()) throw new WorkflowError("This campaign has already ended. Change its dates first.");
    await assertCapacity(db, c, id);
  }
  const now = nowIso();
  await guardedBatch(db, [
    db
      .prepare(
        "UPDATE promotion_campaigns SET status = ?, version = version + 1, updated_by = ?, updated_at = ? WHERE id = ? AND version = ?",
      )
      .bind(status, actor.id, now, id, version),
    db.prepare("INSERT INTO write_guards (ok) VALUES (changes())"),
    auditStatement(
      db,
      { actorId: actor.id, action: `promotion.${status}`, entityType: "promotion", entityId: id, summary: c.headline },
      now,
    ),
    db.prepare("DELETE FROM write_guards"),
  ]);
}

export async function deleteCampaign(db: D1Database, id: number, actor: Actor) {
  assertCan(actor.role, "monetization.manage");
  const res = await db.batch([
    db
      .prepare("UPDATE promotion_campaigns SET deleted_at = ?, status = 'archived' WHERE id = ? AND deleted_at IS NULL")
      .bind(nowIso(), id),
    auditStatement(db, { actorId: actor.id, action: "promotion.delete", entityType: "promotion", entityId: id }),
  ]);
  if (!res[0]?.meta.changes) throw new NotFoundError("Campaign not found.");
}

// ── Public read ──
export interface LivePromotion {
  id: number;
  placement: Placement;
  headline: string;
  body: string | null;
  disclosure_label: string;
  creative_key: string | null;
  creative_alt: string | null;
  advertiser_name: string;
}

export async function livePromotions(
  db: D1Database,
  placement: Placement,
  target: { categoryId?: number; softwareId?: number } = {},
  now = nowIso(),
): Promise<LivePromotion[]> {
  const where =
    placement === "category_feature"
      ? "AND p.target_category_id = ?2"
      : placement === "sponsored_alternative"
        ? "AND p.target_software_id = ?2"
        : "AND ?2 = 0";
  const targetId =
    placement === "category_feature"
      ? (target.categoryId ?? -1)
      : placement === "sponsored_alternative"
        ? (target.softwareId ?? -1)
        : 0;
  return (
    await db
      .prepare(
        `SELECT p.id, p.placement, p.headline, p.body, p.disclosure_label, a.name AS advertiser_name,
           m.r2_key AS creative_key, m.alt_text AS creative_alt
         FROM promotion_campaigns p JOIN advertisers a ON a.id = p.advertiser_id
         LEFT JOIN media m ON m.id = p.creative_media_id AND m.deleted_at IS NULL
         WHERE ${LIVE_PROMOTION_SQL("p")} AND p.placement = ?3 ${where}
         ORDER BY p.priority DESC, p.start_at, p.id LIMIT ?4`,
      )
      .bind(now, targetId, placement, MAX_SLOTS[placement])
      .all<LivePromotion>()
  ).results;
}

/** Server-side impression count: once per render of a live unit, bots excluded by the caller. */
export async function recordImpressions(db: D1Database, promos: LivePromotion[], day = today()) {
  if (!promos.length) return;
  await db.batch(
    promos.map((p) =>
      db
        .prepare(
          `INSERT INTO impression_stats (day, promotion_id, placement, impressions) VALUES (?, ?, ?, 1)
           ON CONFLICT(day, promotion_id, placement) DO UPDATE SET impressions = impressions + 1`,
        )
        .bind(day, p.id, p.placement),
    ),
  );
}
