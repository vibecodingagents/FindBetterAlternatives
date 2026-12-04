/** Helpers for the All categories page (/categories/). */

/**
 * A short card summary: the first sentence, plus the second when the first is very short and both fit.
 * Never cuts a word; falls back to a word-boundary trim with an ellipsis for run-on text.
 */
export function shortSummary(text: string | null | undefined, max = 150): string {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  const sentences = t.match(/[^.!?]+[.!?]+(?=\s|$)|[^.!?]+$/g)?.map((s) => s.trim()) ?? [t];
  let out = sentences[0] ?? t;
  const second = sentences[1];
  if (out.length < 70 && second && out.length + 1 + second.length <= max) out = `${out} ${second}`;
  if (out.length <= max) return out;
  const cut = out.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 40)).replace(/[,;:\s]+$/, "")}…`;
}

/**
 * Columns for the wide-screen grid: 4 unless that leaves a single card on the last row, then 3 if that avoids it.
 * Returns a Tailwind class (written out in full so the build keeps it).
 */
export function wideColumnsClass(count: number): string {
  if (count % 4 === 1 && count % 3 !== 1) return "lg:grid-cols-3";
  return "lg:grid-cols-4";
}

export type CategoryIconKey =
  | "ai"
  | "automation"
  | "cloud"
  | "chat"
  | "support"
  | "design"
  | "code"
  | "email"
  | "marketing"
  | "tasks"
  | "publishing"
  | "sales"
  | "security"
  | "website"
  | "grid";

/** Picks a built-in icon from the category's slug and name; unknown categories get a neutral grid icon. */
export function categoryIcon(slug: string, name: string): CategoryIconKey {
  const s = `${slug} ${name}`.toLowerCase();
  const rules: [RegExp, CategoryIconKey][] = [
    [/\bai\b|assistant|chatbot|\bllm/, "ai"],
    [/automat|workflow|integration/, "automation"],
    [/storage|cloud|backup|file/, "cloud"],
    [/support|help ?desk|service desk/, "support"],
    [/design|creative|video|photo/, "design"],
    [/develop|code|programming|devops|database|hosting/, "code"],
    [/website|site builder|\bcms\b/, "website"],
    [/email|newsletter/, "email"],
    [/crm|sales/, "sales"],
    [/marketing|seo|social|advertis/, "marketing"],
    [/publish|blog|writing/, "publishing"],
    [/security|password|privacy/, "security"],
    [/productiv|task|project|notes?\b/, "tasks"],
    [/collaborat|chat|meeting|communicat/, "chat"],
  ];
  return rules.find(([re]) => re.test(s))?.[1] ?? "grid";
}

export const toolCount = (n: number) => (n === 0 ? "No tools yet" : `${n} tool${n === 1 ? "" : "s"}`);
