/** Small, strict FormData readers. All return trimmed strings; nothing is trusted from the client. */
export const str = (form: FormData, name: string): string => {
  const v = form.get(name);
  return typeof v === "string" ? v.trim() : "";
};

export const optStr = (form: FormData, name: string): string | null => str(form, name) || null;

export const bool = (form: FormData, name: string): boolean => {
  const v = form.get(name);
  return v === "on" || v === "1" || v === "true";
};

export const int = (form: FormData, name: string): number | null => {
  const v = str(form, name);
  if (!/^-?\d+$/.test(v)) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : null;
};

export const ints = (form: FormData, name: string): number[] =>
  form
    .getAll(name)
    .map((v) => (typeof v === "string" && /^\d+$/.test(v) ? Number(v) : NaN))
    .filter((n) => Number.isSafeInteger(n));

export const strs = (form: FormData, name: string): string[] =>
  form.getAll(name).flatMap((v) => (typeof v === "string" && v.trim() ? [v.trim()] : []));

/** One value per line (textarea), blanks removed. */
export const lines = (form: FormData, name: string): string[] =>
  str(form, name)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

/** Only allow same-site admin paths as post-login/redirect targets (prevents open redirects). */
export function safeAdminNext(next: string | null | undefined, fallback = "/admin/"): string {
  if (!next || !next.startsWith("/admin/") || next.startsWith("//") || next.includes("\\")) return fallback;
  return next;
}
