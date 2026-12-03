import { assertCan } from "../auth/permissions";
import { auditStatement } from "../audit";
import { NotFoundError, ValidationError, WorkflowError } from "../errors";
import { nowIso, toIsoOrNull } from "../time";
import { safeHttpUrl } from "../validation";
import type { Actor } from "../content/store";
import { guardedBatch } from "./common";

/**
 * Affiliate destinations (MONETIZATION.md §B). A link can only be activated once the partnership has been verified,
 * and only one link per product is active (enforced by a partial unique index).
 */
export interface AffiliateLink {
  id: number;
  software_id: number;
  software_name?: string;
  software_slug?: string;
  partner: string;
  approved_url: string;
  button_label: string | null;
  disclosure: string;
  active: number;
  partnership_verified_at: string | null;
  last_reviewed_at: string | null;
  version: number;
  updated_at: string;
}

export interface AffiliateInput {
  softwareId: number;
  partner: string;
  approvedUrl: string;
  buttonLabel: string;
  disclosure: string;
  partnershipVerifiedAt: string;
  lastReviewedAt: string;
}

function validate(i: AffiliateInput) {
  const e: Record<string, string> = {};
  if (!i.softwareId) e["software_id"] = "Choose a product.";
  if (!i.partner || i.partner.length > 120) e["partner"] = "Enter the affiliate programme or network (max 120).";
  const url = safeHttpUrl(i.approvedUrl);
  if (!url || !url.startsWith("https://"))
    e["approved_url"] = "Enter the exact https:// destination approved by the partner.";
  if (i.buttonLabel.length > 60) e["button_label"] = "Keep the label under 60 characters.";
  if (!i.disclosure || i.disclosure.length > 300) e["disclosure"] = "A disclosure is required (max 300 characters).";
  const verified = i.partnershipVerifiedAt ? toIsoOrNull(i.partnershipVerifiedAt) : null;
  if (i.partnershipVerifiedAt && !verified) e["partnership_verified_at"] = "Use a valid date.";
  const reviewed = i.lastReviewedAt ? toIsoOrNull(i.lastReviewedAt) : null;
  if (i.lastReviewedAt && !reviewed) e["last_reviewed_at"] = "Use a valid date.";
  if (Object.keys(e).length) throw new ValidationError(e);
  return { url: url as string, verified, reviewed };
}

export async function listAffiliateLinks(db: D1Database, softwareId?: number): Promise<AffiliateLink[]> {
  return (
    await db
      .prepare(
        `SELECT a.*, s.name AS software_name, s.slug AS software_slug FROM affiliate_links a
         JOIN software s ON s.id = a.software_id ${softwareId ? "WHERE a.software_id = ?" : ""}
         ORDER BY a.active DESC, a.updated_at DESC LIMIT 500`,
      )
      .bind(...(softwareId ? [softwareId] : []))
      .all<AffiliateLink>()
  ).results;
}

export async function getAffiliateLink(db: D1Database, id: number) {
  return db.prepare("SELECT * FROM affiliate_links WHERE id = ?").bind(id).first<AffiliateLink>();
}

export async function createAffiliateLink(db: D1Database, i: AffiliateInput, actor: Actor): Promise<number> {
  assertCan(actor.role, "monetization.manage");
  const v = validate(i);
  const now = nowIso();
  const row = await db
    .prepare(
      `INSERT INTO affiliate_links (software_id, partner, approved_url, button_label, disclosure, active,
         partnership_verified_at, last_reviewed_at, created_by, updated_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?) RETURNING id`,
    )
    .bind(
      i.softwareId,
      i.partner,
      v.url,
      i.buttonLabel || null,
      i.disclosure,
      v.verified,
      v.reviewed,
      actor.id,
      actor.id,
      now,
      now,
    )
    .first<{ id: number }>();
  if (!row) throw new Error("Affiliate link was not created.");
  await auditStatement(db, {
    actorId: actor.id,
    action: "affiliate.create",
    entityType: "affiliate_link",
    entityId: row.id,
    summary: `${i.partner} (inactive)`,
    ipHash: actor.ipHash ?? null,
  }).run();
  return row.id;
}

/** Saving changes always deactivates the link, so a changed destination must be re-activated deliberately. */
export async function updateAffiliateLink(
  db: D1Database,
  id: number,
  version: number,
  i: AffiliateInput,
  actor: Actor,
) {
  assertCan(actor.role, "monetization.manage");
  const v = validate(i);
  const now = nowIso();
  await guardedBatch(db, [
    db
      .prepare(
        `UPDATE affiliate_links SET partner = ?, approved_url = ?, button_label = ?, disclosure = ?, active = 0,
           partnership_verified_at = ?, last_reviewed_at = ?, version = version + 1, updated_by = ?, updated_at = ?
         WHERE id = ? AND version = ?`,
      )
      .bind(i.partner, v.url, i.buttonLabel || null, i.disclosure, v.verified, v.reviewed, actor.id, now, id, version),
    db.prepare("INSERT INTO write_guards (ok) VALUES (changes())"),
    auditStatement(
      db,
      { actorId: actor.id, action: "affiliate.update", entityType: "affiliate_link", entityId: id, summary: i.partner },
      now,
    ),
    db.prepare("DELETE FROM write_guards"),
  ]);
}

export async function setAffiliateActive(db: D1Database, id: number, version: number, active: boolean, actor: Actor) {
  assertCan(actor.role, "monetization.manage");
  const link = await getAffiliateLink(db, id);
  if (!link) throw new NotFoundError("Affiliate link not found.");
  if (active && !link.partnership_verified_at)
    throw new WorkflowError("Record the date the partnership was verified before activating this link.");
  const now = nowIso();
  await guardedBatch(db, [
    // Only one active link per product: activating this one deactivates any other.
    ...(active
      ? [
          db
            .prepare("UPDATE affiliate_links SET active = 0 WHERE software_id = ? AND id <> ? AND active = 1")
            .bind(link.software_id, id),
        ]
      : []),
    db
      .prepare(
        "UPDATE affiliate_links SET active = ?, version = version + 1, updated_by = ?, updated_at = ? WHERE id = ? AND version = ?",
      )
      .bind(active ? 1 : 0, actor.id, now, id, version),
    db.prepare("INSERT INTO write_guards (ok) VALUES (changes())"),
    auditStatement(
      db,
      {
        actorId: actor.id,
        action: active ? "affiliate.activate" : "affiliate.deactivate",
        entityType: "affiliate_link",
        entityId: id,
        summary: link.partner,
      },
      now,
    ),
    db.prepare("DELETE FROM write_guards"),
  ]);
}

export async function deleteAffiliateLink(db: D1Database, id: number, actor: Actor) {
  assertCan(actor.role, "monetization.manage");
  const res = await db.batch([
    db.prepare("DELETE FROM affiliate_links WHERE id = ?").bind(id),
    auditStatement(db, { actorId: actor.id, action: "affiliate.delete", entityType: "affiliate_link", entityId: id }),
  ]);
  if (!res[0]?.meta.changes) throw new NotFoundError("Affiliate link not found.");
}
