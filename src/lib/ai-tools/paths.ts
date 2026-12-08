import { PUBLIC_STATUS_SQL } from "../workflow";

/**
 * AI Tools directory (docs: AI Tools stage 1). The directory is the category "AI Tools" (slug `ai-tools`, no parent)
 * and its direct subcategories. They are ordinary CMS categories, served at their own URLs:
 *
 *   AI Tools root      → /ai-tools/
 *   AI subcategory     → /ai-tools/{slug}/
 *   any other category → /categories/{slug}/
 *
 * Tools keep one canonical page at /software/{slug}/; /ai-tools/tool/{slug}/ redirects there.
 */
export const AI_ROOT_SLUG = "ai-tools";
/** Slugs an AI subcategory may not use, because /ai-tools/{slug}/ is already taken by another route. */
export const AI_RESERVED_SLUGS = new Set(["tool"]);

export interface CategoryPathInput {
  slug: string;
  parent_slug?: string | null;
}

export const isAiRoot = (c: CategoryPathInput) => c.slug === AI_ROOT_SLUG && !c.parent_slug;
export const isAiSubcategory = (c: CategoryPathInput) => c.parent_slug === AI_ROOT_SLUG;

/** Public URL of a category, following the table above. */
export function categoryPath(c: CategoryPathInput): string {
  if (isAiRoot(c)) return "/ai-tools/";
  if (isAiSubcategory(c)) return `/ai-tools/${c.slug}/`;
  return `/categories/${c.slug}/`;
}

/** SQL: the slug of category `alias`'s parent (NULL for top-level categories). */
export const parentSlugSql = (alias: string) =>
  `(SELECT p.slug FROM categories p WHERE p.id = ${alias}.parent_id AND p.deleted_at IS NULL)`;

/** SQL: true when category `alias` is a direct child of the AI Tools root. */
export const isAiSubSql = (alias: string) =>
  `EXISTS (SELECT 1 FROM categories p WHERE p.id = ${alias}.parent_id AND p.slug = '${AI_ROOT_SLUG}'
           AND p.parent_id IS NULL AND p.deleted_at IS NULL)`;

/** SQL: true when category `alias` is the AI Tools root. */
export const isAiRootSql = (alias: string) => `(${alias}.slug = '${AI_ROOT_SLUG}' AND ${alias}.parent_id IS NULL)`;

/**
 * SQL: every tool listed in category `alias` is live (and there is at least one). Soft-deleted tools are ignored.
 * An AI category page is public only while this holds, so visitors never see a half-filled category.
 */
export const allToolsLiveSql = (alias: string) =>
  `(EXISTS (SELECT 1 FROM software_categories x JOIN software s ON s.id = x.software_id
            WHERE x.category_id = ${alias}.id AND s.deleted_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM software_categories x JOIN software s ON s.id = x.software_id
            WHERE x.category_id = ${alias}.id AND s.deleted_at IS NULL AND s.status NOT IN ${PUBLIC_STATUS_SQL}))`;

const liveSql = (alias: string) => `${alias}.status IN ${PUBLIC_STATUS_SQL} AND ${alias}.deleted_at IS NULL`;

/**
 * SQL: category `alias` may be shown publicly. Ordinary categories: published. AI subcategory: published, under a
 * published root, with all its tools live. AI root: published with at least one visible subcategory.
 */
export function categoryVisibleSql(alias: string): string {
  const child = "k";
  const rootLive = `EXISTS (SELECT 1 FROM categories r WHERE r.id = ${alias}.parent_id AND ${liveSql("r")})`;
  const visibleChild = `EXISTS (SELECT 1 FROM categories ${child} WHERE ${child}.parent_id = ${alias}.id
                          AND ${liveSql(child)} AND ${allToolsLiveSql(child)})`;
  return `(${liveSql(alias)} AND CASE
            WHEN ${isAiRootSql(alias)} THEN ${visibleChild}
            WHEN ${isAiSubSql(alias)} THEN ${rootLive} AND ${allToolsLiveSql(alias)}
            ELSE 1 END)`;
}

export interface NavLink {
  label: string;
  href: string;
}

/**
 * The main menu with "AI Tools" while the directory is public, placed after "Categories" (or last). An editor's own
 * /ai-tools/ link is kept as written; while the directory is not public any such link is left out, so the menu never
 * points at a missing page.
 */
export function withAiToolsLink<T extends NavLink>(nav: T[], directoryLive: boolean): (T | NavLink)[] {
  const isAi = (l: NavLink) => l.href === "/ai-tools/";
  if (!directoryLive) return nav.filter((l) => !isAi(l));
  if (nav.some(isAi)) return nav;
  const out: (T | NavLink)[] = [...nav];
  const at = nav.findIndex((l) => l.href === "/categories/");
  out.splice(at >= 0 ? at + 1 : out.length, 0, { label: "AI Tools", href: "/ai-tools/" });
  return out;
}
