import { ValidationError } from "../errors";
import type { Row } from "./entities";

/**
 * Canonical comparison identity: products ordered alphabetically by slug, slug "{a}-vs-{b}".
 * The reverse URL is redirected by the public route.
 */
export async function canonicalizeComparison(db: D1Database, values: Row): Promise<Row> {
  const ids = [values["software_a_id"], values["software_b_id"]];
  const rows = (
    await db
      .prepare("SELECT id, slug FROM software WHERE id IN (?, ?) AND deleted_at IS NULL")
      .bind(ids[0] ?? null, ids[1] ?? null)
      .all<{ id: number; slug: string }>()
  ).results;
  const a = rows.find((r) => r.id === ids[0]);
  const b = rows.find((r) => r.id === ids[1]);
  if (!a || !b) throw new ValidationError({ software_a_id: "Both products must exist." });
  const [first, second] = a.slug < b.slug ? [a, b] : [b, a];
  return { ...values, software_a_id: first.id, software_b_id: second.id, slug: `${first.slug}-vs-${second.slug}` };
}
