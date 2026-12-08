/**
 * Option lists for admin selects (include drafts: editors may link to unpublished records).
 * Sub-categories are labelled "Parent › Child" and listed directly under their parent, so the
 * AI Tools sub-categories stay together instead of being scattered through one long A–Z list.
 */
export async function categoryOptions(db: D1Database) {
  return (
    await db
      .prepare(
        `SELECT c.id, c.status,
                CASE WHEN p.id IS NULL THEN c.name ELSE p.name || ' › ' || c.name END AS name
           FROM categories c
           LEFT JOIN categories p ON p.id = c.parent_id AND p.deleted_at IS NULL
          WHERE c.deleted_at IS NULL
          ORDER BY COALESCE(p.name, c.name) COLLATE NOCASE, p.id IS NOT NULL, c.sort_order, c.name COLLATE NOCASE`,
      )
      .all<{ id: number; name: string; status: string }>()
  ).results;
}

export async function softwareOptions(db: D1Database) {
  return (
    await db
      .prepare("SELECT id, name, slug, status FROM software WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE")
      .all<{ id: number; name: string; slug: string; status: string }>()
  ).results;
}

export async function softwareCategoryIds(db: D1Database, softwareId: number): Promise<number[]> {
  return (
    await db
      .prepare("SELECT category_id FROM software_categories WHERE software_id = ?")
      .bind(softwareId)
      .all<{ category_id: number }>()
  ).results.map((r) => r.category_id);
}

export const jsonList = (v: unknown): string[] => {
  try {
    const a: unknown = JSON.parse(typeof v === "string" ? v : "[]");
    return Array.isArray(a) ? a.map(String) : [];
  } catch {
    return [];
  }
};
