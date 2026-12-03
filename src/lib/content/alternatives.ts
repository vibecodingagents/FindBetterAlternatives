import { assertCan } from "../auth/permissions";
import { auditStatement } from "../audit";
import { NotFoundError, ValidationError } from "../errors";
import { nowIso } from "../time";
import type { Actor } from "./store";

/**
 * Editorial "X is an alternative to Y" relationships. Ranking is editorial only; sponsored
 * placements live in promotion_campaigns and can never change these ranks (MONETIZATION.md).
 */
export interface AlternativeRow {
  id: number;
  source_software_id: number;
  candidate_software_id: number;
  candidate_name: string;
  candidate_slug: string;
  candidate_status: string;
  editorial_rank: number;
  best_for: string | null;
  rationale: string;
  tradeoffs: string | null;
  status: "draft" | "published";
  updated_at: string;
}

export async function listAlternatives(db: D1Database, sourceId: number): Promise<AlternativeRow[]> {
  return (
    await db
      .prepare(
        `SELECT a.id, a.source_software_id, a.candidate_software_id, s.name AS candidate_name, s.slug AS candidate_slug,
                s.status AS candidate_status, a.editorial_rank, a.best_for, a.rationale, a.tradeoffs, a.status, a.updated_at
         FROM alternatives a JOIN software s ON s.id = a.candidate_software_id
         WHERE a.source_software_id = ? AND s.deleted_at IS NULL ORDER BY a.editorial_rank, s.name`,
      )
      .bind(sourceId)
      .all<AlternativeRow>()
  ).results;
}

export interface AlternativeInput {
  sourceId: number;
  candidateId: number;
  rank: number;
  bestFor: string;
  rationale: string;
  tradeoffs: string;
}

export async function saveAlternative(db: D1Database, input: AlternativeInput, actor: Actor): Promise<void> {
  assertCan(actor.role, "content.edit");
  const errors: Record<string, string> = {};
  if (!input.candidateId || input.candidateId === input.sourceId)
    errors["candidate_id"] = "Choose a different product.";
  if (input.rationale.trim().length < 20)
    errors["rationale"] = "Explain why this is a good alternative (20+ characters).";
  if (input.rationale.length > 1500) errors["rationale"] = "Keep the rationale under 1,500 characters.";
  if (input.bestFor.length > 160) errors["best_for"] = "Keep under 160 characters.";
  if (input.tradeoffs.length > 1500) errors["tradeoffs"] = "Keep under 1,500 characters.";
  if (!Number.isInteger(input.rank) || input.rank < 1 || input.rank > 1000) errors["rank"] = "Rank must be 1–1000.";
  if (Object.keys(errors).length) throw new ValidationError(errors);
  const exists = await db
    .prepare("SELECT COUNT(*) AS n FROM software WHERE id IN (?, ?) AND deleted_at IS NULL")
    .bind(input.sourceId, input.candidateId)
    .first<{ n: number }>();
  if (exists?.n !== 2) throw new ValidationError({ candidate_id: "Product not found." });
  const now = nowIso();
  // Editing a relationship returns it to draft so the change is reviewed before going live.
  await db.batch([
    db
      .prepare(
        `INSERT INTO alternatives (source_software_id, candidate_software_id, editorial_rank, best_for, rationale, tradeoffs, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?)
         ON CONFLICT(source_software_id, candidate_software_id) DO UPDATE SET
           editorial_rank = excluded.editorial_rank, best_for = excluded.best_for, rationale = excluded.rationale,
           tradeoffs = excluded.tradeoffs, status = 'draft', version = alternatives.version + 1, updated_at = excluded.updated_at`,
      )
      .bind(
        input.sourceId,
        input.candidateId,
        input.rank,
        input.bestFor.trim() || null,
        input.rationale.trim(),
        input.tradeoffs.trim() || null,
        now,
        now,
      ),
    auditStatement(db, {
      actorId: actor.id,
      action: "alternative.save",
      entityType: "software",
      entityId: input.sourceId,
      summary: `candidate #${input.candidateId} rank ${input.rank}`,
      ipHash: actor.ipHash ?? null,
    }),
  ]);
}

async function getAlt(db: D1Database, id: number) {
  const r = await db
    .prepare("SELECT * FROM alternatives WHERE id = ?")
    .bind(id)
    .first<{ id: number; source_software_id: number; candidate_software_id: number }>();
  if (!r) throw new NotFoundError("Alternative not found.");
  return r;
}

export async function setAlternativeStatus(db: D1Database, id: number, status: "draft" | "published", actor: Actor) {
  assertCan(actor.role, "content.publish");
  const alt = await getAlt(db, id);
  const now = nowIso();
  await db.batch([
    db
      .prepare(
        "UPDATE alternatives SET status = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?, version = version + 1 WHERE id = ?",
      )
      .bind(status, actor.id, now, now, id),
    auditStatement(db, {
      actorId: actor.id,
      action: status === "published" ? "alternative.publish" : "alternative.unpublish",
      entityType: "software",
      entityId: alt.source_software_id,
      summary: `candidate #${alt.candidate_software_id}`,
    }),
  ]);
}

export async function removeAlternative(db: D1Database, id: number, actor: Actor) {
  const alt = await getAlt(db, id);
  const live = await db.prepare("SELECT status FROM alternatives WHERE id = ?").bind(id).first<{ status: string }>();
  assertCan(actor.role, live?.status === "published" ? "content.publish" : "content.edit");
  await db.batch([
    db.prepare("DELETE FROM alternatives WHERE id = ?").bind(id),
    auditStatement(db, {
      actorId: actor.id,
      action: "alternative.remove",
      entityType: "software",
      entityId: alt.source_software_id,
      summary: `candidate #${alt.candidate_software_id}`,
    }),
  ]);
}
