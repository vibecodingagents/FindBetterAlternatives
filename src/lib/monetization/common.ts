import { ConflictError } from "../errors";

export const PLACEMENTS = ["home_feature", "category_feature", "sponsored_alternative", "banner"] as const;
export type Placement = (typeof PLACEMENTS)[number];

/** Maximum simultaneous live campaigns per placement and target (MONETIZATION.md: enforce max slots). */
export const MAX_SLOTS: Record<Placement, number> = {
  home_feature: 3,
  category_feature: 2,
  sponsored_alternative: 1,
  banner: 1,
};

export const PLACEMENT_LABELS: Record<Placement, string> = {
  home_feature: "Homepage feature",
  category_feature: "Category page feature",
  sponsored_alternative: "Sponsored card on an alternatives page",
  banner: "Banner on software profiles",
};

/** Accepts `YYYY-MM-DDTHH:MM` (datetime-local, interpreted as UTC) or full ISO; returns ISO or null. */
export function utcInput(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)
    ? `${v}:00.000Z`
    : /^\d{4}-\d{2}-\d{2}$/.test(v)
      ? `${v}T00:00:00.000Z`
      : v;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/** ISO → value for a datetime-local input (UTC). */
export const toUtcInput = (iso: string | null | undefined) => (iso ? iso.slice(0, 16) : "");

/** Requests from crawlers and link checkers are never counted as clicks or impressions. */
export function isBot(userAgent: string | null): boolean {
  if (!userAgent) return true;
  return /bot|crawl|spider|slurp|preview|fetch|monitor|curl|wget|python|httpclient|headless|lighthouse|facebookexternalhit|embedly/i.test(
    userAgent,
  );
}

export const today = (now = new Date()) => now.toISOString().slice(0, 10);

/** Runs statements with the write-guard pattern used across the CMS (stale version → ConflictError). */
export async function guardedBatch(db: D1Database, stmts: D1PreparedStatement[]) {
  try {
    return await db.batch(stmts);
  } catch (e) {
    if (e instanceof Error && /CHECK constraint failed: (write_guards|ok = 1)/.test(e.message))
      throw new ConflictError();
    throw e;
  }
}
