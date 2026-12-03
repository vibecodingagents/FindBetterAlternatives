import { PUBLIC_STATUS_SQL } from "../workflow";
import { nowIso } from "../time";
import { today } from "./common";

/**
 * Outbound links (ADR-006). Visitors only ever see /go/{slug}/ or /go/promo/{id}/; the destination is looked up
 * server-side, so the redirect target can never come from the request (no open redirect).
 */
export type LinkType = "official" | "affiliate" | "promotion";
export const CLICK_PLACEMENTS = [
  "profile",
  "alternatives",
  "comparison",
  "card",
  "home",
  "category",
  "banner",
  "",
] as const;

export interface Outbound {
  url: string;
  type: LinkType;
  softwareId: number;
  promotionId: number;
}

export async function resolveSoftwareOutbound(db: D1Database, slug: string): Promise<Outbound | null> {
  const row = await db
    .prepare(
      `SELECT s.id, s.official_url,
         (SELECT approved_url FROM affiliate_links a
          WHERE a.software_id = s.id AND a.active = 1 AND a.partnership_verified_at IS NOT NULL) AS affiliate_url
       FROM software s WHERE s.slug = ? AND s.status IN ${PUBLIC_STATUS_SQL} AND s.deleted_at IS NULL`,
    )
    .bind(slug)
    .first<{ id: number; official_url: string | null; affiliate_url: string | null }>();
  if (!row) return null;
  if (row.affiliate_url) return { url: row.affiliate_url, type: "affiliate", softwareId: row.id, promotionId: 0 };
  if (row.official_url) return { url: row.official_url, type: "official", softwareId: row.id, promotionId: 0 };
  return null;
}

/** Same live rules as the public modules: active, paid or waived, and inside its schedule right now. */
export const LIVE_PROMOTION_SQL = (alias: string) =>
  `${alias}.status = 'active' AND ${alias}.paid_status IN ('paid','waived') AND ${alias}.deleted_at IS NULL
   AND ${alias}.start_at <= ?1 AND ${alias}.end_at > ?1`;

export async function resolvePromotionOutbound(db: D1Database, id: number, now = nowIso()): Promise<Outbound | null> {
  const row = await db
    .prepare(
      `SELECT p.id, p.destination_url, p.software_id FROM promotion_campaigns p WHERE ${LIVE_PROMOTION_SQL("p")} AND p.id = ?2`,
    )
    .bind(now, id)
    .first<{ id: number; destination_url: string; software_id: number | null }>();
  if (!row) return null;
  return { url: row.destination_url, type: "promotion", softwareId: row.software_id ?? 0, promotionId: row.id };
}

/** Privacy-safe daily aggregate: no IP, cookie or user identifier is stored. */
export function clickStatement(db: D1Database, o: Outbound, placement: string, day = today()) {
  return db
    .prepare(
      `INSERT INTO click_stats (day, software_id, promotion_id, link_type, placement, clicks) VALUES (?, ?, ?, ?, ?, 1)
       ON CONFLICT(day, software_id, promotion_id, link_type, placement) DO UPDATE SET clicks = clicks + 1`,
    )
    .bind(day, o.softwareId, o.promotionId, o.type, placement);
}

export function placementParam(url: URL): string {
  const p = url.searchParams.get("from") ?? "";
  return (CLICK_PLACEMENTS as readonly string[]).includes(p) ? p : "";
}

export async function activeAffiliate(db: D1Database, softwareId: number) {
  return db
    .prepare(
      `SELECT button_label, disclosure FROM affiliate_links
       WHERE software_id = ? AND active = 1 AND partnership_verified_at IS NOT NULL`,
    )
    .bind(softwareId)
    .first<{ button_label: string | null; disclosure: string }>();
}
