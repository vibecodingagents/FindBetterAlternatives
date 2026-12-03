import { readBlocks } from "../blocks";
import { isPublicStatus } from "../workflow";
import type { EntityType, Row } from "./entities";

/** Editorial review checklist for software profiles (docs/LAUNCH_100_PRODUCTS.md "Content minimum"). */
export const SOFTWARE_CHECKLIST = {
  official_url: "Official website and company identity verified",
  summary_original: "Summary is original (not copied from the vendor or competitors)",
  pricing: "Pricing model verified, or pricing left unstated",
  platforms: "Platforms and key use cases checked against official sources",
  alternatives: "Alternatives are relevant, with written rationale (no forced links)",
  media_rights: "Logo/screenshots have permission or none are used",
} as const;
export type ChecklistKey = keyof typeof SOFTWARE_CHECKLIST;
export const CHECKLIST_KEYS = Object.keys(SOFTWARE_CHECKLIST) as ChecklistKey[];

export function parseChecklist(json: unknown): Record<ChecklistKey, boolean> {
  let obj: Record<string, unknown> = {};
  try {
    obj = typeof json === "string" ? (JSON.parse(json) as Record<string, unknown>) : {};
  } catch {
    obj = {};
  }
  return Object.fromEntries(CHECKLIST_KEYS.map((k) => [k, obj[k] === true])) as Record<ChecklistKey, boolean>;
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

async function statusOf(db: D1Database, table: string, id: unknown): Promise<string | null> {
  if (typeof id !== "number") return null;
  const r = await db
    .prepare(`SELECT status FROM ${table} WHERE id = ? AND deleted_at IS NULL`)
    .bind(id)
    .first<{ status: string }>();
  return r?.status ?? null;
}

/** Problems that block approve/publish. An empty list means the record may proceed. */
export async function readinessProblems(
  db: D1Database,
  type: EntityType,
  rec: Row,
  action: "approve" | "publish",
): Promise<string[]> {
  const p: string[] = [];
  if (type === "software") {
    if (str(rec["summary"]).length < 80) p.push("Write an original summary of at least 80 characters.");
    if (!str(rec["official_url"])) p.push("Add the verified official website.");
    if (rec["needs_verification"] === 1) p.push('Clear "needs verification" once facts are checked.');
    if (!rec["last_verified_at"]) p.push("Set the last-verified date.");
    if (!rec["primary_category_id"]) p.push("Choose a primary category.");
    if (str(rec["price_text"]) && !rec["price_verified_at"])
      p.push("Add the date the price was verified, or clear it.");
    const checklist = parseChecklist(rec["review_checklist"]);
    const missing = CHECKLIST_KEYS.filter((k) => !checklist[k]);
    if (missing.length) p.push(`Complete the review checklist (${missing.length} item(s) unchecked).`);
    if (action === "publish") {
      const cat = await statusOf(db, "categories", rec["primary_category_id"]);
      if (cat && !isPublicStatus(cat)) p.push("Publish the primary category first.");
    }
  } else if (type === "category") {
    if (!str(rec["description"])) p.push("Write a category description.");
  } else if (type === "comparison") {
    if (!str(rec["summary"])) p.push("Write a comparison summary.");
    if (!rec["last_verified_at"]) p.push("Set the last-verified date.");
    if (action === "publish") {
      for (const k of ["software_a_id", "software_b_id"]) {
        const s = await statusOf(db, "software", rec[k]);
        if (!s || !isPublicStatus(s)) p.push("Both products must be published first.");
      }
    }
  } else {
    if (!str(rec["title"])) p.push("Add a title.");
    if (readBlocks(String(rec["body_blocks"] ?? "")).length === 0) p.push("Add at least one content block.");
    if (rec["template"] === "sponsored" && !str(rec["sponsor_disclosure"]))
      p.push("Sponsored pages need a sponsor disclosure.");
  }
  return [...new Set(p)];
}
