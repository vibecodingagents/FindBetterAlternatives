/** Option lists for admin selects (include drafts: editors may link to unpublished records). */
export async function categoryOptions(db: D1Database) {
  return (
    await db
      .prepare("SELECT id, name, status FROM categories WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE")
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
