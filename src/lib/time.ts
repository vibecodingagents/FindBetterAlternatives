/** All timestamps are stored as UTC ISO-8601 strings (ADR-002). */
export const nowIso = (now: Date = new Date()): string => now.toISOString();

export const addMs = (iso: string, ms: number): string => new Date(Date.parse(iso) + ms).toISOString();

/** Accepts `YYYY-MM-DD` or a full ISO timestamp; returns ISO or null. */
export function toIsoOrNull(value: string | null | undefined): string | null {
  if (!value) return null;
  const v = value.trim();
  if (!v) return null;
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00.000Z` : v);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

export const isoDate = (iso: string | null | undefined): string => (iso ? iso.slice(0, 10) : "");
