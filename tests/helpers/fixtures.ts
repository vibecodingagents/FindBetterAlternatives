import { createRecord, getRecord, transitionRecord, type Actor } from "~/lib/content/store";
import { CHECKLIST_KEYS } from "~/lib/content/readiness";
import { normalizeDomain, normalizeName } from "~/lib/validation";
import type { Role } from "~/lib/auth/permissions";
import { insertUser } from "./db";

export async function actors(db: D1Database) {
  const mk = async (role: Role): Promise<Actor> => ({ id: await insertUser(db, role), role });
  return {
    admin: await mk("admin"),
    publisher: await mk("publisher"),
    reviewer: await mk("reviewer"),
    editor: await mk("editor"),
    viewer: await mk("viewer"),
    monetization: await mk("monetization"),
  };
}

const version = async (db: D1Database, type: Parameters<typeof getRecord>[1], id: number) =>
  Number((await getRecord(db, type, id))?.["version"]);

/** Drives a record through submit → approve → publish with appropriate roles. */
export async function publishThrough(
  db: D1Database,
  type: Parameters<typeof getRecord>[1],
  id: number,
  a: Awaited<ReturnType<typeof actors>>,
) {
  await transitionRecord(db, type, id, await version(db, type, id), "submit", a.editor);
  await transitionRecord(db, type, id, await version(db, type, id), "approve", a.reviewer);
  await transitionRecord(db, type, id, await version(db, type, id), "publish", a.publisher);
}

export async function publishedCategory(db: D1Database, a: Awaited<ReturnType<typeof actors>>, slug = "note-taking") {
  const id = await createRecord(
    db,
    "category",
    { name: slug, slug, description: `Tools for ${slug}.`, intro_blocks: "[]", sort_order: 0, noindex: 0 },
    a.editor,
  );
  await publishThrough(db, "category", id, a);
  return id;
}

/** A software record that satisfies every readiness rule. */
export function readySoftware(slug: string, categoryId: number) {
  const url = `https://${slug}.example.com`;
  return {
    values: {
      name: slug[0]?.toUpperCase() + slug.slice(1),
      slug,
      name_normalized: normalizeName(slug),
      domain_normalized: normalizeDomain(url),
      tagline: `${slug} tagline`,
      summary: `${slug} is an original editorial summary written for testing that is comfortably longer than eighty characters.`,
      body_blocks: "[]",
      official_url: url,
      primary_category_id: categoryId,
      price_model: "freemium",
      platforms: '["web"]',
      source_urls: JSON.stringify([url]),
      last_verified_at: "2026-12-01T00:00:00.000Z",
      needs_verification: 0,
      review_checklist: JSON.stringify(Object.fromEntries(CHECKLIST_KEYS.map((k) => [k, true]))),
      noindex: 0,
    },
    rel: { categoryIds: [categoryId] },
  };
}
