/** Helpers for the All categories page (/categories/). */

/**
 * A short card summary (about three card lines): the first sentence, plus the second when the first is very short
 * and both fit. A first sentence that is too long ends at a natural break (colon, semicolon or dash, else a comma)
 * rather than mid-phrase. Never cuts a word.
 */
export function shortSummary(text: string | null | undefined, max = 95): string {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  const sentences = t.match(/[^.!?]+[.!?]+(?=\s|$)|[^.!?]+$/g)?.map((x) => x.trim()) ?? [t];
  let out = sentences[0] ?? t;
  const second = sentences[1];
  if (out.length < 60 && second && out.length + 1 + second.length <= max) out = `${out} ${second}`;
  if (out.length <= max) return out;
  const head = out.slice(0, max);
  // A colon, semicolon or dash usually ends a complete thought: finish the sentence there.
  const strong = Math.max(
    head.lastIndexOf(":"),
    head.lastIndexOf(";"),
    head.lastIndexOf(" – "),
    head.lastIndexOf(" — "),
  );
  if (strong >= 40) return `${head.slice(0, strong).trim()}.`;
  // Otherwise stop at the last comma (or word) and drop a dangling "and"/"or".
  let comma = head.lastIndexOf(",");
  // Step back past a short trailing aside such as ", in some cases".
  while (comma >= 40) {
    const prev = head.lastIndexOf(",", comma - 1);
    if (prev < 40 || comma - prev > 16) break;
    comma = prev;
  }
  const cut = comma >= 40 ? head.slice(0, comma) : head.slice(0, Math.max(head.lastIndexOf(" "), 40));
  return `${cut.replace(/(\s+(and|or|with|to|for|of|the|a|an))+$/i, "").replace(/[,;:\s]+$/, "")}…`;
}

/**
 * Columns for the wide-screen grid: 4 unless that leaves a single card on the last row, then 3 if that avoids it.
 * Returns a Tailwind class (written out in full so the build keeps it).
 */
export function wideColumnsClass(count: number): string {
  if (count % 4 === 1 && count % 3 !== 1) return "lg:grid-cols-3";
  return "lg:grid-cols-4";
}

const MD_COLS: Record<number, string> = { 2: "md:grid-cols-2", 3: "md:grid-cols-3", 4: "md:grid-cols-4" };
const LG_COLS: Record<number, string> = { 2: "lg:grid-cols-2", 3: "lg:grid-cols-3", 4: "lg:grid-cols-4" };
const XL_COLS: Record<number, string> = { 2: "xl:grid-cols-2", 3: "xl:grid-cols-3", 4: "xl:grid-cols-4" };

/**
 * Picks the first column count (in order of preference) that doesn't leave a single card alone on the last row;
 * falls back to the first choice when every option would.
 */
export function evenColumns(count: number, choices: number[]): number {
  const first = choices[0] ?? 3;
  return choices.find((c) => count <= c || count % c !== 1) ?? first;
}
/** Tailwind class for `evenColumns` at a breakpoint (written out in full so the build keeps it). */
export const columnsClass = (bp: "md" | "lg" | "xl", cols: number) =>
  ({ md: MD_COLS, lg: LG_COLS, xl: XL_COLS })[bp][cols] ?? "";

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
  | "grid"
  | "search"
  | "book"
  | "pen"
  | "detect"
  | "globe"
  | "image"
  | "video"
  | "play"
  | "wave"
  | "mic"
  | "music"
  | "user"
  | "cube"
  | "presentation"
  | "calendar"
  | "library"
  | "table"
  | "chart"
  | "form"
  | "share"
  | "phone"
  | "cart"
  | "users"
  | "briefcase"
  | "dollar"
  | "trend"
  | "scale"
  | "lock"
  | "check"
  | "cpu"
  | "tag"
  | "bot"
  | "gear"
  | "graduation"
  | "language"
  | "heart"
  | "leaf"
  | "dumbbell"
  | "shirt"
  | "plane"
  | "gamepad"
  | "building"
  | "home"
  | "ruler"
  | "factory"
  | "truck"
  | "sprout";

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
    [/publish|blog|writing|\bdocs?\b|wiki|whiteboard/, "publishing"],
    [/security|password|privacy/, "security"],
    [/productiv|task|project|notes?\b/, "tasks"],
    [/collaborat|chat|meeting|communicat/, "chat"],
  ];
  return rules.find(([re]) => re.test(s))?.[1] ?? "grid";
}

/**
 * The category a group of products mostly belongs to (by primary category), for a "See more" link.
 * Ties go to the category that appears first; products without a public category are ignored.
 */
export function majorityCategory(categorySlugs: (string | null | undefined)[]): string | null {
  const counts = new Map<string, number>();
  for (const c of categorySlugs) if (c) counts.set(c, (counts.get(c) ?? 0) + 1);
  let best: string | null = null;
  for (const [slug, n] of counts) if (best === null || n > (counts.get(best) ?? 0)) best = slug;
  return best;
}

export const toolCount = (n: number) => (n === 0 ? "No tools yet" : `${n} tool${n === 1 ? "" : "s"}`);
