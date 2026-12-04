import { ValidationError } from "../errors";
import { CUSTOM_SHARE_MIMES, CUSTOM_SHARE_MIN_HEIGHT, CUSTOM_SHARE_MIN_WIDTH, shareImageProblem } from "../share-image";

export interface ShareImageOption {
  id: number;
  r2_key: string;
  filename: string;
  alt_text: string;
  width: number;
  height: number;
}

/** Media library images that pass the share image rules' format and minimum size (newest first). */
export async function shareImageOptions(db: D1Database): Promise<ShareImageOption[]> {
  const rows = (
    await db
      .prepare(
        `SELECT id, r2_key, filename, alt_text, mime, width, height FROM media
          WHERE deleted_at IS NULL AND mime IN (${CUSTOM_SHARE_MIMES.map(() => "?").join(",")})
            AND width >= ? AND height >= ?
          ORDER BY id DESC LIMIT 500`,
      )
      .bind(...CUSTOM_SHARE_MIMES, CUSTOM_SHARE_MIN_WIDTH, CUSTOM_SHARE_MIN_HEIGHT)
      .all<ShareImageOption & { mime: string }>()
  ).results;
  return rows.filter((r) => shareImageProblem(r) === null);
}

/** Server-side check of a submitted share image id; throws a field error the form shows next to the picker. */
export async function assertShareImage(db: D1Database, id: unknown): Promise<void> {
  if (typeof id !== "number") return;
  const m = await db
    .prepare("SELECT mime, width, height FROM media WHERE id = ? AND deleted_at IS NULL")
    .bind(id)
    .first<{ mime: string; width: number | null; height: number | null }>();
  const problem = shareImageProblem(m);
  if (problem) throw new ValidationError({ og_media_id: problem });
}
