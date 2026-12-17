import { mediaIdsIn, readBlocks, softwareSlugsIn, type Block } from "../blocks";
import { mediaByIds, mediaUrl } from "../media";
import { PUBLIC_STATUS_SQL } from "../workflow";
import { ROOT_COLLECTIONS } from "../content/entities";
import {
  AI_ROOT_SLUG,
  categoryPath,
  categoryVisibleSql,
  isAiRootSql,
  isAiSubSql,
  parentSlugSql,
} from "../ai-tools/paths";

/**
 * Public read model. Every query filters to live, non-deleted records unless `preview` is set (admin preview only),
 * and selects an explicit column list so private fields (editorial notes, checklists) never reach templates.
 */
const live = (alias: string, preview: boolean) =>
  preview ? `${alias}.deleted_at IS NULL` : `${alias}.status IN ${PUBLIC_STATUS_SQL} AND ${alias}.deleted_at IS NULL`;

/** Editor-chosen share image (media library) columns; all null when the record uses the default card. */
export interface ShareImageCols {
  og_key: string | null;
  og_alt: string | null;
  og_mime: string | null;
  og_width: number | null;
  og_height: number | null;
}
const SHARE_COLS =
  "om.r2_key AS og_key, om.alt_text AS og_alt, om.mime AS og_mime, om.width AS og_width, om.height AS og_height";
const shareJoin = (alias: string) => `LEFT JOIN media om ON om.id = ${alias}.og_media_id AND om.deleted_at IS NULL`;

const SOFTWARE_COLS = `s.id, s.slug, s.name, s.tagline, s.summary, s.body_blocks, s.official_url, s.pricing_url, s.primary_category_id,
  s.price_model, CASE WHEN s.price_verified_at IS NOT NULL THEN s.price_text END AS price_text, s.price_verified_at,
  s.license, s.is_open_source, s.self_hosted, s.platforms, s.source_urls, s.last_verified_at, s.seo_title,
  s.seo_description, s.noindex, s.status, s.published_at, s.updated_at,
  lm.r2_key AS logo_key, lm.alt_text AS logo_alt, ${SHARE_COLS}`;
const LOGO_JOIN = `LEFT JOIN media lm ON lm.id = s.logo_media_id AND lm.deleted_at IS NULL ${shareJoin("s")}`;

export interface PublicSoftware extends ShareImageCols {
  id: number;
  slug: string;
  name: string;
  tagline: string | null;
  summary: string | null;
  body_blocks: string | null;
  official_url: string | null;
  /** The vendor's official pricing page. */
  pricing_url: string | null;
  primary_category_id: number | null;
  price_model: string;
  price_text: string | null;
  price_verified_at: string | null;
  license: string | null;
  is_open_source: number;
  self_hosted: number;
  platforms: string;
  source_urls: string;
  last_verified_at: string | null;
  seo_title: string | null;
  seo_description: string | null;
  noindex: number;
  status: string;
  published_at: string | null;
  updated_at: string;
  logo_key: string | null;
  logo_alt: string | null;
}

export interface PublicCategory extends Partial<ShareImageCols> {
  id: number;
  slug: string;
  name: string;
  description: string | null;
  intro_blocks: string | null;
  seo_title: string | null;
  seo_description: string | null;
  noindex: number;
  status: string;
  updated_at: string;
  /** Slug of the parent category (null for top-level); decides the public URL (see lib/ai-tools/paths.ts). */
  parent_slug?: string | null;
  software_count?: number;
}

export interface SoftwareCard {
  slug: string;
  name: string;
  tagline: string | null;
  price_model: string;
  is_open_source: number;
  self_hosted: number;
  platforms: string;
  logo_key: string | null;
  /** The product's primary category when that category is public; null otherwise. */
  primary_category_slug: string | null;
}

const CARD_COLS =
  "s.slug, s.name, s.tagline, s.price_model, s.is_open_source, s.self_hosted, s.platforms, " +
  "(SELECT r2_key FROM media WHERE id = s.logo_media_id AND deleted_at IS NULL) AS logo_key, " +
  `(SELECT slug FROM categories WHERE id = s.primary_category_id AND status IN ${PUBLIC_STATUS_SQL} AND deleted_at IS NULL) AS primary_category_slug`;

export const parseJsonArray = (v: string | null | undefined): string[] => {
  try {
    const a: unknown = JSON.parse(v ?? "[]");
    return Array.isArray(a) ? a.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

export async function getSoftwareBySlug(db: D1Database, slug: string, preview = false) {
  return db
    .prepare(`SELECT ${SOFTWARE_COLS} FROM software s ${LOGO_JOIN} WHERE s.slug = ? AND ${live("s", preview)}`)
    .bind(slug)
    .first<PublicSoftware>();
}

export async function getSoftwareById(db: D1Database, id: number, preview = false) {
  return db
    .prepare(`SELECT ${SOFTWARE_COLS} FROM software s ${LOGO_JOIN} WHERE s.id = ? AND ${live("s", preview)}`)
    .bind(id)
    .first<PublicSoftware>();
}

export async function categoriesForSoftware(db: D1Database, softwareId: number, preview = false) {
  return (
    await db
      .prepare(
        `SELECT c.id, c.slug, c.name, ${parentSlugSql("c")} AS parent_slug
         FROM categories c JOIN software_categories sc ON sc.category_id = c.id
         WHERE sc.software_id = ? AND ${preview ? live("c", true) : categoryVisibleSql("c")}
         ORDER BY ${isAiSubSql("c")}, c.sort_order, c.name`,
      )
      .bind(softwareId)
      .all<{ id: number; slug: string; name: string; parent_slug: string | null }>()
  ).results;
}

export interface PublicAlternative extends SoftwareCard {
  editorial_rank: number;
  best_for: string | null;
  rationale: string;
  tradeoffs: string | null;
  last_verified_at: string | null;
  official_url: string | null;
  relationship_status: string;
  has_affiliate: number;
}

export async function alternativesFor(db: D1Database, sourceId: number, preview = false) {
  return (
    await db
      .prepare(
        `SELECT ${CARD_COLS}, s.last_verified_at, s.official_url, a.editorial_rank, a.best_for, a.rationale, a.tradeoffs,
                a.status AS relationship_status,
                EXISTS (SELECT 1 FROM affiliate_links l WHERE l.software_id = s.id AND l.active = 1
                        AND l.partnership_verified_at IS NOT NULL) AS has_affiliate
         FROM alternatives a JOIN software s ON s.id = a.candidate_software_id
         WHERE a.source_software_id = ? AND ${live("s", preview)} ${preview ? "" : "AND a.status = 'published'"}
         ORDER BY a.editorial_rank, s.name LIMIT 30`,
      )
      .bind(sourceId)
      .all<PublicAlternative>()
  ).results;
}

/** Published comparisons that include this product, with the slug of the product it is compared with. */
export async function comparisonsFor(db: D1Database, softwareId: number) {
  return (
    await db
      .prepare(
        `SELECT c.slug, c.title, CASE WHEN c.software_a_id = ?1 THEN b.slug ELSE a.slug END AS other_slug FROM comparisons c
         JOIN software a ON a.id = c.software_a_id JOIN software b ON b.id = c.software_b_id
         WHERE (c.software_a_id = ?1 OR c.software_b_id = ?1) AND ${live("c", false)} AND ${live("a", false)} AND ${live("b", false)}
         ORDER BY c.title LIMIT 20`,
      )
      .bind(softwareId)
      .all<{ slug: string; title: string; other_slug: string }>()
  ).results;
}

export async function getCategoryBySlug(db: D1Database, slug: string, preview = false) {
  return db
    .prepare(
      `SELECT c.id, c.slug, c.name, c.description, c.intro_blocks, c.seo_title, c.seo_description, c.noindex, c.status, c.updated_at,
              ${parentSlugSql("c")} AS parent_slug, ${SHARE_COLS}
       FROM categories c ${shareJoin("c")} WHERE c.slug = ? AND ${live("c", preview)}`,
    )
    .bind(slug)
    .first<PublicCategory>();
}

export async function getCategoryById(db: D1Database, id: number, preview = false) {
  return db
    .prepare(
      `SELECT c.id, c.slug, c.name, c.description, c.intro_blocks, c.seo_title, c.seo_description, c.noindex, c.status, c.updated_at,
              ${parentSlugSql("c")} AS parent_slug, ${SHARE_COLS}
       FROM categories c ${shareJoin("c")} WHERE c.id = ? AND ${live("c", preview)}`,
    )
    .bind(id)
    .first<PublicCategory>();
}

/**
 * Top-level categories for /categories/ and the homepage. AI subcategories are listed on /ai-tools/ instead; the
 * AI Tools root appears as one card (once it has a visible subcategory), counting the tools in those subcategories.
 */
export async function listCategories(db: D1Database) {
  return (
    await db
      .prepare(
        `SELECT c.id, c.slug, c.name, c.description, c.intro_blocks, c.seo_title, c.seo_description, c.noindex, c.status, c.updated_at,
           NULL AS parent_slug,
           CASE WHEN ${isAiRootSql("c")} THEN
             (SELECT COUNT(DISTINCT sc.software_id) FROM software_categories sc JOIN software s ON s.id = sc.software_id
              JOIN categories k ON k.id = sc.category_id
              WHERE k.parent_id = c.id AND ${categoryVisibleSql("k")} AND ${live("s", false)})
           ELSE
             (SELECT COUNT(*) FROM software_categories sc JOIN software s ON s.id = sc.software_id
              WHERE sc.category_id = c.id AND ${live("s", false)})
           END AS software_count
         FROM categories c WHERE ${categoryVisibleSql("c")} AND NOT ${isAiSubSql("c")} ORDER BY c.sort_order, c.name`,
      )
      .all<PublicCategory>()
  ).results;
}

export interface SoftwareFilter {
  categoryId?: number;
  openSource?: boolean;
  selfHosted?: boolean;
  free?: boolean;
  platform?: string;
  limit?: number;
  offset?: number;
  preview?: boolean;
}

export async function listSoftwareCards(db: D1Database, f: SoftwareFilter = {}) {
  const where = [live("s", !!f.preview)];
  const binds: (string | number)[] = [];
  if (f.categoryId) {
    where.push("EXISTS (SELECT 1 FROM software_categories sc WHERE sc.software_id = s.id AND sc.category_id = ?)");
    binds.push(f.categoryId);
  }
  if (f.openSource) where.push("s.is_open_source = 1");
  if (f.selfHosted) where.push("s.self_hosted = 1");
  if (f.free) where.push("s.price_model IN ('free','freemium','open_source')");
  if (f.platform) {
    where.push("EXISTS (SELECT 1 FROM json_each(s.platforms) WHERE value = ?)");
    binds.push(f.platform);
  }
  const w = where.join(" AND ");
  const total =
    (
      await db
        .prepare(`SELECT COUNT(*) AS n FROM software s WHERE ${w}`)
        .bind(...binds)
        .first<{ n: number }>()
    )?.n ?? 0;
  const rows = (
    await db
      .prepare(`SELECT ${CARD_COLS} FROM software s WHERE ${w} ORDER BY s.name COLLATE NOCASE LIMIT ? OFFSET ?`)
      .bind(...binds, Math.min(f.limit ?? 48, 100), f.offset ?? 0)
      .all<SoftwareCard>()
  ).results;
  return { rows, total };
}

/** Cards for `software_cards` blocks: only live software, in the editor's order. */
export async function cardsBySlugs(
  db: D1Database,
  slugs: string[],
  preview = false,
): Promise<Map<string, SoftwareCard>> {
  const map = new Map<string, SoftwareCard>();
  for (let i = 0; i < slugs.length; i += 50) {
    const chunk = slugs.slice(i, i + 50);
    const rows = (
      await db
        .prepare(
          `SELECT ${CARD_COLS} FROM software s WHERE s.slug IN (${chunk.map(() => "?").join(",")}) AND ${live("s", preview)}`,
        )
        .bind(...chunk)
        .all<SoftwareCard>()
    ).results;
    for (const r of rows) map.set(r.slug, r);
  }
  return map;
}

export async function resolveBlocks(db: D1Database, json: string | null | undefined, preview = false) {
  const blocks: Block[] = readBlocks(json);
  const [cards, media] = await Promise.all([
    cardsBySlugs(db, softwareSlugsIn(blocks), preview),
    mediaByIds(db, mediaIdsIn(blocks)),
  ]);
  return { blocks, cards, media };
}

export interface PublicComparison extends ShareImageCols {
  id: number;
  slug: string;
  title: string;
  summary: string | null;
  verdict: string | null;
  body_blocks: string | null;
  source_urls: string;
  last_verified_at: string | null;
  seo_title: string | null;
  seo_description: string | null;
  noindex: number;
  software_a_id: number;
  software_b_id: number;
  status: string;
  updated_at: string;
}

export async function getComparisonBySlug(db: D1Database, slug: string, preview = false) {
  return db
    .prepare(
      `SELECT c.id, c.slug, c.title, c.summary, c.verdict, c.body_blocks, c.source_urls, c.last_verified_at, c.seo_title,
              c.seo_description, c.noindex, c.software_a_id, c.software_b_id, c.status, c.updated_at, ${SHARE_COLS}
       FROM comparisons c ${shareJoin("c")} WHERE c.slug = ? AND ${live("c", preview)}`,
    )
    .bind(slug)
    .first<PublicComparison>();
}

export async function getComparisonById(db: D1Database, id: number, preview = false) {
  return db
    .prepare(
      `SELECT c.id, c.slug, c.title, c.summary, c.verdict, c.body_blocks, c.source_urls, c.last_verified_at, c.seo_title,
              c.seo_description, c.noindex, c.software_a_id, c.software_b_id, c.status, c.updated_at, ${SHARE_COLS}
       FROM comparisons c ${shareJoin("c")} WHERE c.id = ? AND ${live("c", preview)}`,
    )
    .bind(id)
    .first<PublicComparison>();
}

export interface PublicPage extends ShareImageCols {
  id: number;
  template: string;
  slug: string;
  title: string;
  excerpt: string | null;
  body_blocks: string;
  author_name: string | null;
  seo_title: string | null;
  seo_description: string | null;
  canonical_url: string | null;
  noindex: number;
  sponsor_disclosure: string | null;
  status: string;
  published_at: string | null;
  updated_at: string;
}

const PAGE_COLS = `p.id, p.template, p.slug, p.title, p.excerpt, p.body_blocks, p.author_name, p.seo_title, p.seo_description,
  p.canonical_url, p.noindex, p.sponsor_disclosure, p.status, p.published_at, p.updated_at, ${SHARE_COLS}`;
const OG_JOIN = shareJoin("p");

export async function getPage(db: D1Database, template: string, slug: string, preview = false) {
  return db
    .prepare(
      `SELECT ${PAGE_COLS} FROM pages p ${OG_JOIN} WHERE p.template = ? AND p.slug = ? AND ${live("p", preview)}`,
    )
    .bind(template, slug)
    .first<PublicPage>();
}

export async function getPageById(db: D1Database, id: number, preview = false) {
  return db
    .prepare(`SELECT ${PAGE_COLS} FROM pages p ${OG_JOIN} WHERE p.id = ? AND ${live("p", preview)}`)
    .bind(id)
    .first<PublicPage>();
}

export async function listPages(db: D1Database, template: string, limit = 50) {
  return (
    await db
      .prepare(
        `SELECT ${PAGE_COLS} FROM pages p ${OG_JOIN} WHERE p.template = ? AND ${live("p", false)} ORDER BY p.published_at DESC LIMIT ?`,
      )
      .bind(template, limit)
      .all<PublicPage>()
  ).results;
}

/** FTS query over live software only. User input is reduced to quoted prefix tokens (no FTS syntax injection). */
export function ftsQuery(q: string): string | null {
  const tokens = q
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .match(/[a-z0-9]+/g);
  if (!tokens?.length) return null;
  return tokens
    .slice(0, 8)
    .map((t) => `"${t}"*`)
    .join(" ");
}

export async function searchSoftware(db: D1Database, q: string, limit = 30): Promise<SoftwareCard[]> {
  const match = ftsQuery(q);
  if (!match) return [];
  return (
    await db
      .prepare(
        `SELECT ${CARD_COLS} FROM software_fts f JOIN software s ON s.id = f.software_id
         WHERE software_fts MATCH ? AND ${live("s", false)} ORDER BY bm25(software_fts, 0, 10.0, 3.0, 1.0) LIMIT ?`,
      )
      .bind(match, limit)
      .all<SoftwareCard>()
  ).results;
}

export interface SitemapEntry {
  path: string;
  lastmod: string;
  /** Site-relative image paths shown on the page (a product's logo), listed as Google image sitemap entries. */
  images?: string[];
}

/** Canonical, indexable, live URLs only (SEO_CONTENT.md). */
export async function sitemapEntries(db: D1Database): Promise<SitemapEntry[]> {
  const out: SitemapEntry[] = [];
  const sw = (
    await db
      .prepare(
        `SELECT s.slug, s.updated_at,
           (SELECT r2_key FROM media WHERE id = s.logo_media_id AND deleted_at IS NULL) AS logo_key,
           EXISTS (SELECT 1 FROM alternatives a JOIN software c ON c.id = a.candidate_software_id
                   WHERE a.source_software_id = s.id AND a.status = 'published' AND ${live("c", false)}) AS has_alts
         FROM software s WHERE ${live("s", false)} AND s.noindex = 0`,
      )
      .all<{ slug: string; updated_at: string; logo_key: string | null; has_alts: number }>()
  ).results;
  for (const s of sw) {
    out.push({
      path: `/software/${s.slug}/`,
      lastmod: s.updated_at,
      ...(s.logo_key ? { images: [mediaUrl(s.logo_key)] } : {}),
    });
    if (s.has_alts) out.push({ path: `/alternatives/${s.slug}/`, lastmod: s.updated_at });
  }
  const cats = (
    await db
      .prepare(
        `SELECT c.slug, ${parentSlugSql("c")} AS parent_slug, c.updated_at FROM categories c
         WHERE ${categoryVisibleSql("c")} AND c.noindex = 0`,
      )
      .all<{ slug: string; parent_slug: string | null; updated_at: string }>()
  ).results;
  if (cats.length)
    out.push({
      path: "/categories/",
      lastmod:
        cats
          .map((c) => c.updated_at)
          .sort()
          .at(-1) ?? "",
    });
  for (const c of cats) out.push({ path: categoryPath(c), lastmod: c.updated_at });
  const cmp = (
    await db
      .prepare(
        `SELECT c.slug, c.updated_at FROM comparisons c JOIN software a ON a.id = c.software_a_id JOIN software b ON b.id = c.software_b_id
         WHERE ${live("c", false)} AND c.noindex = 0 AND ${live("a", false)} AND ${live("b", false)}`,
      )
      .all<{ slug: string; updated_at: string }>()
  ).results;
  for (const c of cmp) out.push({ path: `/compare/${c.slug}/`, lastmod: c.updated_at });
  const pages = (
    await db
      .prepare(
        `SELECT template, slug, updated_at FROM pages p WHERE ${live("p", false)} AND noindex = 0 AND canonical_url IS NULL`,
      )
      .all<{ template: string; slug: string; updated_at: string }>()
  ).results;
  for (const p of pages) {
    const path =
      p.template === "home"
        ? "/"
        : p.template === "guide"
          ? `/guides/${p.slug}/`
          : p.template === "sponsored"
            ? `/sponsored/${p.slug}/`
            : p.template === "collection"
              ? ROOT_COLLECTIONS.has(p.slug)
                ? `/${p.slug}/`
                : `/collections/${p.slug}/`
              : `/${p.slug}/`;
    out.push({ path, lastmod: p.updated_at });
  }
  if (!out.some((e) => e.path === "/")) out.unshift({ path: "/", lastmod: new Date().toISOString() });
  return out;
}

export function sitemapXml(origin: string, entries: SitemapEntry[]): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const images = (e: SitemapEntry) =>
    (e.images ?? []).map((i) => `<image:image><image:loc>${esc(origin + i)}</image:loc></image:image>`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${entries.map((e) => `  <url><loc>${esc(origin + e.path)}</loc><lastmod>${e.lastmod.slice(0, 10)}</lastmod>${images(e)}</url>`).join("\n")}
</urlset>
`;
}

export interface CategorySample {
  slug: string;
  name: string;
  logo_key: string | null;
}

/**
 * Up to `per` published products for each category, for the category directory's logo row. Products with a logo
 * come first, then alphabetical order (the category page's own order); no popularity or ranking is implied.
 */
export async function categorySamples(db: D1Database, per = 4): Promise<Map<number, CategorySample[]>> {
  const rows = (
    await db
      .prepare(
        `SELECT sc.category_id, s.slug, s.name, lm.r2_key AS logo_key
           FROM software_categories sc
           JOIN software s ON s.id = sc.software_id
           LEFT JOIN media lm ON lm.id = s.logo_media_id AND lm.deleted_at IS NULL
          WHERE ${live("s", false)}
          ORDER BY sc.category_id, (lm.r2_key IS NULL), s.name COLLATE NOCASE`,
      )
      .all<CategorySample & { category_id: number }>()
  ).results;
  const map = new Map<number, CategorySample[]>();
  for (const { category_id, ...r } of rows) {
    const list = map.get(category_id) ?? [];
    if (list.length < per) list.push(r);
    map.set(category_id, list);
  }
  return map;
}

export interface RelatedCategory {
  slug: string;
  name: string;
  software_count: number;
  /** Set for AI Tools subcategories, whose pages live under /ai-tools/. */
  parent_slug?: string | null;
}

/**
 * Categories related to this one, from the site's own data: categories that share products with it score 3 per
 * product, and categories holding a published alternative to (or from) one of its products score 1 per link.
 * When fewer than `limit` score, the rest are filled with the largest other categories.
 */
export async function relatedCategories(db: D1Database, categoryId: number, limit = 4): Promise<RelatedCategory[]> {
  const count = `(SELECT COUNT(*) FROM software_categories sc2 JOIN software s2 ON s2.id = sc2.software_id
                   WHERE sc2.category_id = c.id AND ${live("s2", false)})`;
  const rows = (
    await db
      .prepare(
        `WITH mine AS (
           SELECT sc.software_id AS id FROM software_categories sc JOIN software s ON s.id = sc.software_id
            WHERE sc.category_id = ?1 AND ${live("s", false)}),
         links AS (
           SELECT a.candidate_software_id AS other FROM alternatives a
            WHERE a.status = 'published' AND a.source_software_id IN (SELECT id FROM mine)
           UNION ALL
           SELECT a.source_software_id FROM alternatives a
            WHERE a.status = 'published' AND a.candidate_software_id IN (SELECT id FROM mine)),
         scores AS (
           SELECT sc.category_id AS cid, 3 AS w FROM software_categories sc WHERE sc.software_id IN (SELECT id FROM mine)
           UNION ALL
           SELECT sc.category_id, 1 FROM links l
             JOIN software s ON s.id = l.other AND ${live("s", false)}
             JOIN software_categories sc ON sc.software_id = l.other)
         SELECT c.slug, c.name, ${count} AS software_count,
                COALESCE((SELECT SUM(w) FROM scores WHERE cid = c.id), 0) AS score
           FROM categories c
          WHERE c.id <> ?1 AND ${live("c", false)} AND ${count} > 0
            AND NOT ${isAiRootSql("c")} AND NOT ${isAiSubSql("c")}
          ORDER BY score DESC, software_count DESC, c.name COLLATE NOCASE
          LIMIT ?2`,
      )
      .bind(categoryId, limit)
      .all<RelatedCategory & { score: number }>()
  ).results;
  return rows.map(({ slug, name, software_count }) => ({ slug, name, software_count }));
}

/**
 * Other AI Tools subcategories for an AI category page: the nearest ones in workbook order (neighbouring topics),
 * publicly only those that are visible themselves.
 */
export async function relatedAiCategories(
  db: D1Database,
  category: { id: number },
  preview = false,
  limit = 6,
): Promise<RelatedCategory[]> {
  return (
    await db
      .prepare(
        `SELECT c.slug, c.name, '${AI_ROOT_SLUG}' AS parent_slug,
                (SELECT COUNT(*) FROM software_categories sc JOIN software s ON s.id = sc.software_id
                  WHERE sc.category_id = c.id AND ${live("s", preview)}) AS software_count
           FROM categories c
          WHERE c.id <> ?1 AND ${isAiSubSql("c")} AND ${preview ? live("c", true) : categoryVisibleSql("c")}
          ORDER BY ABS(c.sort_order - (SELECT sort_order FROM categories WHERE id = ?1)), c.sort_order
          LIMIT ?2`,
      )
      .bind(category.id, limit)
      .all<RelatedCategory>()
  ).results;
}

// ---------------------------------------------------------------------------------------------------------------
// AI Tools directory (/ai-tools/). See lib/ai-tools/paths.ts for URLs and the visibility rule.

export interface AiCategory extends PublicCategory {
  sort_order: number;
  tools: AiToolCard[];
}

/** The AI Tools root category; publicly only while it is visible (published, with a visible subcategory). */
export async function getAiRoot(db: D1Database, preview = false) {
  return db
    .prepare(
      `SELECT c.id, c.slug, c.name, c.description, c.intro_blocks, c.seo_title, c.seo_description, c.noindex, c.status, c.updated_at,
              NULL AS parent_slug, ${SHARE_COLS}
       FROM categories c ${shareJoin("c")}
       WHERE ${isAiRootSql("c")} AND ${preview ? live("c", true) : categoryVisibleSql("c")}`,
    )
    .first<PublicCategory>();
}

/**
 * AI subcategories in workbook order, each with its tools (alphabetical: no ranking is implied). Publicly only
 * visible subcategories are returned; a preview returns every non-deleted subcategory and tool.
 */
export async function listAiCategories(db: D1Database, preview = false): Promise<AiCategory[]> {
  const cats = (
    await db
      .prepare(
        `SELECT c.id, c.slug, c.name, c.description, c.intro_blocks, c.seo_title, c.seo_description, c.noindex, c.status,
                c.updated_at, c.sort_order, '${AI_ROOT_SLUG}' AS parent_slug
         FROM categories c WHERE ${isAiSubSql("c")} AND ${preview ? live("c", true) : categoryVisibleSql("c")}
         ORDER BY c.sort_order, c.name`,
      )
      .all<Omit<AiCategory, "tools">>()
  ).results;
  if (!cats.length) return [];
  const tools = await aiToolsByCategory(
    db,
    cats.map((c) => c.id),
    preview,
  );
  return cats.map((c) => ({ ...c, tools: tools.get(c.id) ?? [] }));
}

export interface AiCategoryLink {
  slug: string;
  name: string;
}

/** AI subcategory names and slugs in workbook order, for the chip navigation (publicly only visible ones). */
export async function listAiCategoryLinks(db: D1Database, preview = false): Promise<AiCategoryLink[]> {
  return (
    await db
      .prepare(
        `SELECT c.slug, c.name FROM categories c
          WHERE ${isAiSubSql("c")} AND ${preview ? live("c", true) : categoryVisibleSql("c")}
          ORDER BY c.sort_order, c.name`,
      )
      .all<AiCategoryLink>()
  ).results;
}

/** One AI subcategory by slug, with its tools; publicly only while it is visible. */
export async function getAiCategory(db: D1Database, slug: string, preview = false): Promise<AiCategory | null> {
  const c = await db
    .prepare(
      `SELECT c.id, c.slug, c.name, c.description, c.intro_blocks, c.seo_title, c.seo_description, c.noindex, c.status,
              c.updated_at, c.sort_order, '${AI_ROOT_SLUG}' AS parent_slug, ${SHARE_COLS}
       FROM categories c ${shareJoin("c")}
       WHERE c.slug = ? AND ${isAiSubSql("c")} AND ${preview ? live("c", true) : categoryVisibleSql("c")}`,
    )
    .bind(slug)
    .first<Omit<AiCategory, "tools">>();
  if (!c) return null;
  const tools = await aiToolsByCategory(db, [c.id], preview);
  return { ...c, tools: tools.get(c.id) ?? [] };
}

export interface AiToolCard extends SoftwareCard {
  summary: string | null;
  status: string;
}

async function aiToolsByCategory(db: D1Database, ids: number[], preview: boolean) {
  const map = new Map<number, AiToolCard[]>();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const rows = (
      await db
        .prepare(
          `SELECT sc.category_id, ${CARD_COLS}, s.summary, s.status
             FROM software_categories sc JOIN software s ON s.id = sc.software_id
            WHERE sc.category_id IN (${chunk.map(() => "?").join(",")}) AND ${live("s", preview)}
            ORDER BY s.name COLLATE NOCASE`,
        )
        .bind(...chunk)
        .all<AiToolCard & { category_id: number }>()
    ).results;
    for (const { category_id, ...r } of rows) map.set(category_id, [...(map.get(category_id) ?? []), r]);
  }
  return map;
}
