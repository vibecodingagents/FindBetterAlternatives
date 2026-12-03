import { assertCan } from "../auth/permissions";
import { ConflictError, NotFoundError } from "../errors";
import { uploadMedia } from "../media";
import { editPermissionFor } from "../workflow";
import { getRecord, updateRecord, type Actor } from "./store";

/**
 * Uploads a logo into the media library and attaches it to a software profile in one step.
 * Permission and version are checked before anything is stored, so a stale form or a live
 * profile the actor may not edit never leaves a stray upload behind.
 */
export async function uploadSoftwareLogo(
  db: D1Database,
  bucket: R2Bucket,
  softwareId: number,
  expectedVersion: number,
  input: { filename: string; bytes: Uint8Array; alt: string; rights: string },
  actor: Actor,
): Promise<number> {
  const rec = await getRecord(db, "software", softwareId);
  if (!rec || rec["deleted_at"]) throw new NotFoundError(`Software #${softwareId} not found.`);
  assertCan(actor.role, editPermissionFor(String(rec["status"])));
  if (Number(rec["version"]) !== expectedVersion) throw new ConflictError();
  const mediaId = await uploadMedia(db, bucket, input, actor);
  await updateRecord(db, "software", softwareId, expectedVersion, { logo_media_id: mediaId }, actor);
  return mediaId;
}
