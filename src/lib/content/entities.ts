import { categoryPath } from "../ai-tools/paths";
/** Editorial entity definitions shared by the store, admin screens and revision snapshots. */
export type EntityType = "software" | "category" | "comparison" | "page";
export const ENTITY_TYPES: readonly EntityType[] = ["software", "category", "comparison", "page"];

export type SqlValue = string | number | null;
export type Row = Record<string, SqlValue>;

const SYSTEM = [
  "id",
  "status",
  "version",
  "published_at",
  "reviewed_by",
  "reviewed_at",
  "created_by",
  "updated_by",
  "created_at",
  "updated_at",
  "deleted_at",
  "import_job_id",
] as const;

interface EntityDef {
  table: string;
  label: string;
  plural: string;
  adminBase: string;
  titleColumn: string;
  columns: readonly string[];
}

export const ENTITIES: Record<EntityType, EntityDef> = {
  software: {
    table: "software",
    label: "Software",
    plural: "Software",
    adminBase: "/admin/software/",
    titleColumn: "name",
    columns: [
      "id",
      "slug",
      "name",
      "name_normalized",
      "domain_normalized",
      "tagline",
      "summary",
      "body_blocks",
      "official_url",
      "pricing_url",
      "logo_media_id",
      "primary_category_id",
      "price_model",
      "price_text",
      "price_verified_at",
      "license",
      "is_open_source",
      "self_hosted",
      "platforms",
      "source_urls",
      "last_verified_at",
      "needs_verification",
      "editorial_notes",
      "review_checklist",
      "reviewed_by",
      "reviewed_at",
      "seo_title",
      "seo_description",
      "og_media_id",
      "noindex",
      "status",
      "version",
      "published_at",
      "import_job_id",
      "created_by",
      "updated_by",
      "created_at",
      "updated_at",
      "deleted_at",
    ],
  },
  category: {
    table: "categories",
    label: "Category",
    plural: "Categories",
    adminBase: "/admin/categories/",
    titleColumn: "name",
    columns: [
      "id",
      "slug",
      "name",
      "description",
      "intro_blocks",
      "parent_id",
      "sort_order",
      "seo_title",
      "seo_description",
      "og_media_id",
      "noindex",
      "status",
      "version",
      "published_at",
      "created_by",
      "updated_by",
      "created_at",
      "updated_at",
      "deleted_at",
      "reviewed_by",
      "reviewed_at",
    ],
  },
  comparison: {
    table: "comparisons",
    label: "Comparison",
    plural: "Comparisons",
    adminBase: "/admin/comparisons/",
    titleColumn: "title",
    columns: [
      "id",
      "slug",
      "software_a_id",
      "software_b_id",
      "title",
      "summary",
      "verdict",
      "body_blocks",
      "source_urls",
      "last_verified_at",
      "seo_title",
      "seo_description",
      "og_media_id",
      "noindex",
      "status",
      "version",
      "published_at",
      "reviewed_by",
      "reviewed_at",
      "created_by",
      "updated_by",
      "created_at",
      "updated_at",
      "deleted_at",
    ],
  },
  page: {
    table: "pages",
    label: "Page",
    plural: "Pages & guides",
    adminBase: "/admin/pages/",
    titleColumn: "title",
    columns: [
      "id",
      "template",
      "slug",
      "title",
      "excerpt",
      "body_blocks",
      "featured_media_id",
      "category_id",
      "author_name",
      "seo_title",
      "seo_description",
      "canonical_url",
      "og_media_id",
      "noindex",
      "sponsor_disclosure",
      "status",
      "version",
      "scheduled_at",
      "published_at",
      "reviewed_by",
      "reviewed_at",
      "created_by",
      "updated_by",
      "created_at",
      "updated_at",
      "deleted_at",
    ],
  },
};

/** Columns an editor (or rollback) may write. `template` is fixed after a page is created. */
export function editableColumns(type: EntityType): string[] {
  return ENTITIES[type].columns.filter(
    (c) => !(SYSTEM as readonly string[]).includes(c) && !(type === "page" && c === "template"),
  );
}

export const isEntityType = (v: unknown): v is EntityType =>
  typeof v === "string" && (ENTITY_TYPES as readonly string[]).includes(v);

export const PAGE_TEMPLATES = ["page", "guide", "collection", "sponsored", "home"] as const;
export type PageTemplate = (typeof PAGE_TEMPLATES)[number];
export const PAGE_TEMPLATE_LABELS: Record<PageTemplate, string> = {
  page: "General page (/{slug}/), e.g. About, Privacy",
  guide: "Guide / article (/guides/{slug}/)",
  collection: "Collection (/collections/{slug}/, or /free-alternatives/ and /open-source/)",
  sponsored: "Sponsored page (/sponsored/{slug}/, always labeled)",
  home: "Homepage sections (/)",
};

/** Collection slugs served at the site root instead of /collections/{slug}/. */
export const ROOT_COLLECTIONS = new Set(["free-alternatives", "open-source"]);

/** Public URL(s) a record is served at; used for redirects, preview links and the sitemap. */
export function publicPaths(type: EntityType, rec: Row): string[] {
  const slug = String(rec["slug"] ?? "");
  switch (type) {
    case "software":
      return [`/software/${slug}/`, `/alternatives/${slug}/`];
    case "category":
      return [categoryPath({ slug, parent_slug: (rec["parent_slug"] as string | null | undefined) ?? null })];
    case "comparison":
      return [`/compare/${slug}/`];
    case "page": {
      const t = String(rec["template"]);
      if (t === "home") return ["/"];
      if (t === "guide") return [`/guides/${slug}/`];
      if (t === "sponsored") return [`/sponsored/${slug}/`];
      if (t === "collection") return [ROOT_COLLECTIONS.has(slug) ? `/${slug}/` : `/collections/${slug}/`];
      return [`/${slug}/`];
    }
  }
}
