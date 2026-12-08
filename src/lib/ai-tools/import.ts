import { assertCan } from "../auth/permissions";
import { createRecord, updateRecord, type Actor } from "../content/store";
import { normalizeDomain, normalizeName, safeHttpUrl } from "../validation";
import { AI_RESERVED_SLUGS, AI_ROOT_SLUG } from "./paths";
import workbook from "./workbook.json";

/**
 * Idempotent import of the AI Tools workbook (src/lib/ai-tools/workbook.json, made from AI-Tool-Categories.xlsx by
 * scripts/ai-tools-workbook-to-json.py). It only ever creates DRAFTS and adds category links:
 *
 * - the "AI Tools" root and its 64 subcategories (workbook order and exact names), as draft categories;
 * - each new tool as a draft profile linked to every category it is listed in (first listing = primary category);
 * - existing tools (matched by their known slug) get the missing AI category links only: no content, status or
 *   primary-category change, and never a new profile, even when the existing one is missing.
 *
 * Running it again finds everything in place and changes nothing. Descriptions, prices and ratings are never written:
 * new drafts carry only the name, the workbook's official URL (flagged for verification) and a private import note.
 */

export interface WorkbookCategory {
  no: number;
  name: string;
  slug: string;
  mock_slug: string;
  tools: string[];
}
export interface WorkbookTool {
  name: string;
  url: string;
  existing: boolean;
  slug: string;
  categories: number[];
}
export const WORKBOOK = workbook as { source: string; categories: WorkbookCategory[]; tools: WorkbookTool[] };

export const ROOT_NAME = "AI Tools";
/** Puts the AI Tools card after the site's existing categories on /categories/. */
export const ROOT_SORT_ORDER = 1000;
export const IMPORT_NOTE_MARK = "[ai-tools-workbook]";
export const TOOLS_PER_RUN = 25;

type CategoryAction = "create" | "exists" | "conflict";
type ToolAction = "create" | "link" | "up_to_date" | "missing" | "conflict";

export interface PlannedCategory {
  no: number;
  name: string;
  slug: string;
  action: CategoryAction;
  id: number | null;
  note: string | null;
}
export interface PlannedTool {
  name: string;
  slug: string;
  existing: boolean;
  action: ToolAction;
  id: number | null;
  /** Workbook category numbers this tool still needs a link to. */
  missing: number[];
  note: string | null;
}
export interface AiImportPlan {
  root: { action: CategoryAction; id: number | null; note: string | null };
  categories: PlannedCategory[];
  tools: PlannedTool[];
  counts: Record<CategoryAction | ToolAction, number> & { listings: number };
}

interface CatRow {
  id: number;
  slug: string;
  name: string;
  parent_id: number | null;
}
interface SwRow {
  id: number;
  slug: string;
  name: string;
  name_normalized: string;
  domain_normalized: string | null;
  status: string;
  version: number;
  editorial_notes: string | null;
}

async function loadState(db: D1Database) {
  const cats = (
    await db.prepare("SELECT id, slug, name, parent_id FROM categories WHERE deleted_at IS NULL").all<CatRow>()
  ).results;
  const sw = (
    await db
      .prepare(
        `SELECT id, slug, name, name_normalized, domain_normalized, status, version, editorial_notes
         FROM software WHERE deleted_at IS NULL`,
      )
      .all<SwRow>()
  ).results;
  const links = (
    await db.prepare("SELECT software_id, category_id FROM software_categories").all<{
      software_id: number;
      category_id: number;
    }>()
  ).results;
  const deleted = (
    await db
      .prepare("SELECT slug, name, domain_normalized FROM software WHERE deleted_at IS NOT NULL")
      .all<{ slug: string; name: string; domain_normalized: string | null }>()
  ).results;
  const linkMap = new Map<number, Set<number>>();
  for (const l of links) linkMap.set(l.software_id, (linkMap.get(l.software_id) ?? new Set()).add(l.category_id));
  return { cats, sw, linkMap, deleted };
}

/** What an import would do now, without changing anything (the admin "preview" and the post-run report). */
export async function planAiImport(db: D1Database): Promise<AiImportPlan> {
  const { cats, sw, linkMap, deleted } = await loadState(db);
  const bySlug = new Map(cats.map((c) => [c.slug, c]));

  const rootRow = bySlug.get(AI_ROOT_SLUG);
  const root: AiImportPlan["root"] = !rootRow
    ? { action: "create", id: null, note: null }
    : rootRow.parent_id === null
      ? { action: "exists", id: rootRow.id, note: null }
      : { action: "conflict", id: rootRow.id, note: `Slug “${AI_ROOT_SLUG}” is used by a subcategory.` };

  const categories: PlannedCategory[] = WORKBOOK.categories.map((c) => {
    const base = { no: c.no, name: c.name, slug: c.slug };
    if (AI_RESERVED_SLUGS.has(c.slug))
      return { ...base, action: "conflict", id: null, note: `“${c.slug}” is a reserved URL.` };
    const row = bySlug.get(c.slug);
    if (!row) return { ...base, action: "create", id: null, note: null };
    if (root.id !== null && row.parent_id === root.id)
      return {
        ...base,
        action: "exists",
        id: row.id,
        note: row.name === c.name ? null : `Name in the CMS is “${row.name}” (kept).`,
      };
    return { ...base, action: "conflict", id: row.id, note: `Slug “${c.slug}” is used by another category.` };
  });
  const catIdByNo = new Map(categories.filter((c) => c.action === "exists").map((c) => [c.no, c.id as number]));

  const swBySlug = new Map(sw.map((s) => [s.slug, s]));
  const tools: PlannedTool[] = WORKBOOK.tools.map((t) => {
    const base = { name: t.name, slug: t.slug, existing: t.existing };
    const row = swBySlug.get(t.slug);
    const linked = row ? (linkMap.get(row.id) ?? new Set<number>()) : new Set<number>();
    // Category links still to add; categories that will be created in this run count as missing too.
    const missing = t.categories.filter((no) => {
      const cid = catIdByNo.get(no);
      const planned = categories.find((c) => c.no === no);
      return planned?.action !== "conflict" && (cid === undefined || !linked.has(cid));
    });
    if (t.existing) {
      if (!row)
        return {
          ...base,
          action: "missing",
          id: null,
          missing,
          note: "Existing profile not found: skipped (never created).",
        };
      return { ...base, action: missing.length ? "link" : "up_to_date", id: row.id, missing, note: null };
    }
    const domain = normalizeDomain(t.url);
    if (row) {
      // Ours from an earlier run (import mark or same official domain) → just top up links; anything else conflicts.
      const ours =
        (row.editorial_notes ?? "").includes(IMPORT_NOTE_MARK) || (!!domain && row.domain_normalized === domain);
      if (!ours)
        return {
          ...base,
          action: "conflict",
          id: row.id,
          missing,
          note: `Slug “${t.slug}” belongs to “${row.name}”, a different product.`,
        };
      return { ...base, action: missing.length ? "link" : "up_to_date", id: row.id, missing, note: null };
    }
    const nameNorm = normalizeName(t.name);
    const clash = sw.find(
      (s) => (domain && s.domain_normalized === domain) || (nameNorm && s.name_normalized === nameNorm),
    );
    if (clash)
      return {
        ...base,
        action: "conflict",
        id: clash.id,
        missing,
        note: `Matches the existing profile “${clash.name}” (/software/${clash.slug}/) by name or domain: not imported.`,
      };
    // A soft-deleted profile of the same product stays in the recycle bin untouched; say so, so an editor can choose.
    const binned = deleted.find((d) => d.slug === t.slug || (!!domain && d.domain_normalized === domain));
    return {
      ...base,
      action: "create",
      id: null,
      missing,
      note: binned
        ? `A deleted profile “${binned.name}” (/software/${binned.slug}/) is in the recycle bin; it stays deleted and a new draft is created.`
        : null,
    };
  });

  const counts = {
    create: 0,
    exists: 0,
    conflict: 0,
    link: 0,
    up_to_date: 0,
    missing: 0,
    listings: WORKBOOK.tools.reduce((n, t) => n + t.categories.length, 0),
  };
  for (const c of categories) counts[c.action]++;
  for (const t of tools) counts[t.action]++;
  return { root, categories, tools, counts };
}

export interface AiImportResult {
  categoriesCreated: number;
  toolsCreated: number;
  toolsLinked: number;
  remaining: number;
  plan: AiImportPlan;
}

/**
 * Applies the plan: categories first (all at once), then up to `limit` tools per call, so each admin request stays
 * small. Call again until `remaining` is 0. Safe to repeat at any point.
 */
export async function runAiImport(db: D1Database, actor: Actor, limit = TOOLS_PER_RUN): Promise<AiImportResult> {
  assertCan(actor.role, "content.publish");
  let plan = await planAiImport(db);
  if (plan.root.action === "conflict") throw new Error(plan.root.note ?? "AI Tools root conflict.");

  let categoriesCreated = 0;
  let rootId = plan.root.id;
  if (rootId === null) {
    rootId = await createRecord(
      db,
      "category",
      {
        name: ROOT_NAME,
        slug: AI_ROOT_SLUG,
        description: null,
        intro_blocks: "[]",
        parent_id: null,
        sort_order: ROOT_SORT_ORDER,
        noindex: 0,
      },
      actor,
    );
    categoriesCreated++;
  }
  for (const c of plan.categories) {
    if (c.action !== "create") continue;
    await createRecord(
      db,
      "category",
      {
        name: c.name,
        slug: c.slug,
        description: null,
        intro_blocks: "[]",
        parent_id: rootId,
        sort_order: c.no,
        noindex: 0,
      },
      actor,
    );
    categoriesCreated++;
  }
  if (categoriesCreated) plan = await planAiImport(db);

  const catIdByNo = new Map(plan.categories.filter((c) => c.action === "exists").map((c) => [c.no, c.id as number]));
  const byName = new Map(WORKBOOK.tools.map((t) => [t.slug, t]));
  const todo = plan.tools.filter((t) => t.action === "create" || t.action === "link");
  let toolsCreated = 0;
  let toolsLinked = 0;
  for (const t of todo.slice(0, Math.max(1, limit))) {
    const src = byName.get(t.slug);
    if (!src) continue;
    const add = t.missing.map((no) => catIdByNo.get(no)).filter((id): id is number => id !== undefined);
    if (t.action === "create") {
      const url = safeHttpUrl(src.url);
      const names = src.categories.map((no) => WORKBOOK.categories.find((c) => c.no === no)?.name).filter(Boolean);
      await createRecord(
        db,
        "software",
        {
          name: src.name,
          slug: src.slug,
          name_normalized: normalizeName(src.name) || src.slug.replace(/-/g, ""),
          domain_normalized: normalizeDomain(url),
          tagline: null,
          summary: null,
          body_blocks: "[]",
          official_url: url,
          primary_category_id: add[0] ?? null,
          price_model: "unknown",
          platforms: "[]",
          source_urls: "[]",
          needs_verification: 1,
          editorial_notes:
            `${IMPORT_NOTE_MARK} Imported from ${WORKBOOK.source}. Categories: ${names.join("; ")}. ` +
            "The official URL comes from the workbook and has not been verified yet. No description, price or rating has been written.",
          review_checklist: "{}",
          noindex: 0,
        },
        actor,
        { categoryIds: add },
      );
      toolsCreated++;
    } else if (t.id !== null && add.length) {
      const row = await db
        .prepare("SELECT version FROM software WHERE id = ? AND deleted_at IS NULL")
        .bind(t.id)
        .first<{ version: number }>();
      const current = (
        await db.prepare("SELECT category_id FROM software_categories WHERE software_id = ?").bind(t.id).all<{
          category_id: number;
        }>()
      ).results.map((r) => r.category_id);
      if (!row) continue;
      // Links only: no other column changes, so content, status and the primary category stay as they are.
      await updateRecord(
        db,
        "software",
        t.id,
        row.version,
        {},
        actor,
        { categoryIds: [...new Set([...current, ...add])] },
        "ai_category_add",
      );
      toolsLinked++;
    }
  }
  const after = await planAiImport(db);
  return {
    categoriesCreated,
    toolsCreated,
    toolsLinked,
    remaining: after.tools.filter((t) => t.action === "create" || t.action === "link").length,
    plan: after,
  };
}
