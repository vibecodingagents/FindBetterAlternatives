/**
 * Aggregated monetization metrics. Counts are approximate (bots excluded by user agent, no deduplication by
 * visitor because no identifiers are stored). Revenue is never estimated here.
 */
export async function clickSummary(db: D1Database, days = 30) {
  const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const byType = (
    await db
      .prepare("SELECT link_type, SUM(clicks) AS clicks FROM click_stats WHERE day >= ? GROUP BY link_type")
      .bind(since)
      .all<{ link_type: string; clicks: number }>()
  ).results;
  const topSoftware = (
    await db
      .prepare(
        `SELECT s.name, s.slug, c.link_type, SUM(c.clicks) AS clicks FROM click_stats c JOIN software s ON s.id = c.software_id
         WHERE c.day >= ? AND c.software_id > 0 GROUP BY c.software_id, c.link_type ORDER BY clicks DESC LIMIT 20`,
      )
      .bind(since)
      .all<{ name: string; slug: string; link_type: string; clicks: number }>()
  ).results;
  const promotions = (
    await db
      .prepare(
        `SELECT p.id, p.headline, p.placement, p.status, p.paid_status, p.end_at,
           (SELECT coalesce(SUM(impressions), 0) FROM impression_stats i WHERE i.promotion_id = p.id AND i.day >= ?1) AS impressions,
           (SELECT coalesce(SUM(clicks), 0) FROM click_stats c WHERE c.promotion_id = p.id AND c.day >= ?1) AS clicks
         FROM promotion_campaigns p WHERE p.deleted_at IS NULL AND p.end_at >= ?2 ORDER BY p.end_at LIMIT 50`,
      )
      .bind(since, `${since}T00:00:00.000Z`)
      .all<{
        id: number;
        headline: string;
        placement: string;
        status: string;
        paid_status: string;
        end_at: string;
        impressions: number;
        clicks: number;
      }>()
  ).results;
  return { since, byType, topSoftware, promotions };
}

export async function expiringCampaigns(db: D1Database, withinDays = 7) {
  const now = new Date();
  return (
    await db
      .prepare(
        `SELECT id, headline, end_at FROM promotion_campaigns
         WHERE deleted_at IS NULL AND status = 'active' AND end_at > ? AND end_at <= ? ORDER BY end_at`,
      )
      .bind(now.toISOString(), new Date(now.getTime() + withinDays * 86_400_000).toISOString())
      .all<{ id: number; headline: string; end_at: string }>()
  ).results;
}
