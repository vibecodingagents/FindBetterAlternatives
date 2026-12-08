import {
  alternativesFor,
  categoriesForSoftware,
  comparisonsFor,
  getSoftwareById,
  listSoftwareCards,
  listAiCategoryLinks,
  relatedAiCategories,
  relatedCategories,
  resolveBlocks,
  type PublicCategory,
  type PublicComparison,
  type PublicPage,
  type PublicSoftware,
} from "./content";
import { ROOT_COLLECTIONS } from "../content/entities";
import { isAiSubcategory } from "../ai-tools/paths";
import { PLATFORMS } from "../content/forms";
import { activeAffiliate } from "../monetization/outbound";

/**
 * View models shared by the public routes and the admin preview route, so a preview renders exactly the
 * template visitors will see. `preview` widens queries to unpublished records (admin-only).
 */
export async function loadSoftwareView(db: D1Database, sw: PublicSoftware, preview: boolean) {
  const [categories, alternatives, comparisons, body, affiliate] = await Promise.all([
    categoriesForSoftware(db, sw.id, preview),
    alternativesFor(db, sw.id, preview),
    comparisonsFor(db, sw.id),
    resolveBlocks(db, sw.body_blocks, preview),
    activeAffiliate(db, sw.id),
  ]);
  const primary = categories.find((c) => c.id === sw.primary_category_id) ?? categories[0] ?? null;
  return { sw, categories, primary, alternatives, comparisons, body, affiliate };
}
export type SoftwareView = Awaited<ReturnType<typeof loadSoftwareView>>;

export const CATEGORY_PAGE_SIZE = 48;

export interface ListingFilter {
  free?: boolean;
  openSource?: boolean;
  selfHosted?: boolean;
  platform?: string;
}

/** Reads listing filters from the query string; unknown values are ignored. */
export function filterParams(url: URL): ListingFilter {
  const f: ListingFilter = {};
  if (url.searchParams.get("free") === "1") f.free = true;
  if (url.searchParams.get("open_source") === "1") f.openSource = true;
  if (url.searchParams.get("self_hosted") === "1") f.selfHosted = true;
  const p = url.searchParams.get("platform");
  if (p && (PLATFORMS as readonly string[]).includes(p)) f.platform = p;
  return f;
}

export const isFiltered = (f: ListingFilter) => Object.keys(f).length > 0;

export async function loadCategoryView(
  db: D1Database,
  category: PublicCategory,
  page: number,
  preview: boolean,
  filter: ListingFilter = {},
) {
  const ai = isAiSubcategory(category);
  const [listing, intro, related, aiNav] = await Promise.all([
    listSoftwareCards(db, {
      ...filter,
      categoryId: category.id,
      limit: CATEGORY_PAGE_SIZE,
      offset: (page - 1) * CATEGORY_PAGE_SIZE,
      preview,
    }),
    resolveBlocks(db, category.intro_blocks, preview),
    ai ? relatedAiCategories(db, category, preview) : relatedCategories(db, category.id),
    ai ? listAiCategoryLinks(db, preview) : Promise.resolve([]),
  ]);
  // The header badge always shows the category's full size, even while a filter narrows the list.
  const totalTools = isFiltered(filter)
    ? (await listSoftwareCards(db, { categoryId: category.id, limit: 1, offset: 0, preview })).total
    : listing.total;
  return {
    category,
    related,
    /** AI Tools subcategories for the chip navigation (AI categories only). */
    aiNav,
    totalTools,
    page,
    listing,
    intro,
    filter,
    pages: Math.max(1, Math.ceil(listing.total / CATEGORY_PAGE_SIZE)),
  };
}
export type CategoryView = Awaited<ReturnType<typeof loadCategoryView>>;

/** Returns null when either product is not visible (a comparison is only public while both sides are). */
export async function loadComparisonView(db: D1Database, cmp: PublicComparison, preview: boolean) {
  const [a, b, body, affA, affB] = await Promise.all([
    getSoftwareById(db, cmp.software_a_id, preview),
    getSoftwareById(db, cmp.software_b_id, preview),
    resolveBlocks(db, cmp.body_blocks, preview),
    activeAffiliate(db, cmp.software_a_id),
    activeAffiliate(db, cmp.software_b_id),
  ]);
  if (!a || !b) return null;
  return {
    cmp,
    a,
    b,
    body,
    affiliates: new Map([
      [a.id, affA],
      [b.id, affB],
    ]),
  };
}
export type ComparisonView = NonNullable<Awaited<ReturnType<typeof loadComparisonView>>>;

/** Automatic listing appended to the two root collections. */
const COLLECTION_FILTERS: Record<string, { free?: boolean; openSource?: boolean }> = {
  "free-alternatives": { free: true },
  "open-source": { openSource: true },
};

export async function loadPageView(db: D1Database, page: PublicPage, preview: boolean) {
  const body = await resolveBlocks(db, page.body_blocks, preview);
  const filter =
    page.template === "collection" && ROOT_COLLECTIONS.has(page.slug) ? COLLECTION_FILTERS[page.slug] : null;
  const listing = filter ? await listSoftwareCards(db, { ...filter, limit: 100, preview }) : null;
  return { page, body, listing };
}
export type PageView = Awaited<ReturnType<typeof loadPageView>>;

export function pagePath(p: Pick<PublicPage, "template" | "slug">): string {
  switch (p.template) {
    case "home":
      return "/";
    case "guide":
      return `/guides/${p.slug}/`;
    case "sponsored":
      return `/sponsored/${p.slug}/`;
    case "collection":
      return ROOT_COLLECTIONS.has(p.slug) ? `/${p.slug}/` : `/collections/${p.slug}/`;
    default:
      return `/${p.slug}/`;
  }
}

/** Positive integer `?page=` parameter, or null when malformed (callers 404 rather than serve duplicates). */
export function pageParam(url: URL): number | null {
  const raw = url.searchParams.get("page");
  if (raw === null) return 1;
  if (!/^[1-9]\d{0,3}$/.test(raw)) return null;
  return Number(raw);
}
