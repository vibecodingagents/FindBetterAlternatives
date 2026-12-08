/**
 * Search-result titles and meta descriptions built from a page's own verified data. Nothing here invents facts: every
 * phrase comes from the product's tagline, pricing model, platforms or its editor-picked alternatives.
 */

/** Google shows roughly 60 characters of a title. */
export const TITLE_MAX = 60;
/** Meta descriptions aim for 120–160 characters. */
export const DESC_MIN = 120;
export const DESC_MAX = 160;

/**
 * The full `<title>`: the page title plus " | {site}" when that still fits in {@link TITLE_MAX} characters.
 * A longer page title is used on its own, so the words that describe the page are not cut off in results.
 */
export function fullPageTitle(title: string, siteName: string, max = TITLE_MAX): string {
  const t = title.trim();
  if (!t || t === siteName) return siteName;
  const withSite = `${t} | ${siteName}`;
  return withSite.length <= max ? withSite : t;
}

const firstFit = (options: string[], max: number, fallback: string) => options.find((o) => o.length <= max) ?? fallback;

/**
 * The automatic title of a software profile when the editor has not set an SEO title. It leads with the product name
 * (the main search phrase) and what the profile covers, and deliberately leaves out "alternatives" so it does not
 * compete with the product's own alternatives page.
 */
export function softwareAutoTitle(name: string, max = TITLE_MAX): string {
  const n = name.trim();
  return firstFit(
    [`${n}: Features, Pricing Model and Platforms`, `${n}: Features and Pricing Model`, `${n}: Features and Pricing`],
    max,
    n,
  );
}

/** The title of a product's alternatives page; it always contains "[Name] Alternatives". */
export function alternativesTitle(name: string, year: number, max = TITLE_MAX): string {
  const n = name.trim();
  return firstFit(
    [
      `Best ${n} Alternatives & Competitors (${year})`,
      `Best ${n} Alternatives (${year})`,
      `${n} Alternatives (${year})`,
    ],
    max,
    `${n} Alternatives`,
  );
}

/** "a, b and c" */
export function listJoin(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** Shortens text to at most `max` characters at a word boundary, ending with "…". */
export function clip(text: string, max = DESC_MAX): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.–-]+$/, "")}…`;
}

const sentence = (s: string) => {
  const t = s.trim();
  return !t ? "" : /[.!?…]$/.test(t) ? t : `${t}.`;
};

/**
 * Builds a description from a lead sentence and optional extras. Each slot is a list of wordings, longest first; the
 * longest wording that keeps the total within {@link DESC_MAX} is added. A slot that cannot fit is skipped.
 */
export function composeDescription(lead: string, slots: string[][], max = DESC_MAX): string {
  let out = clip(sentence(lead), max);
  for (const options of slots) {
    const fit = options.map(sentence).find((o) => o && out.length + 1 + o.length <= max);
    if (fit) out = `${out} ${fit}`;
  }
  return out;
}

const PRICE_PHRASES: Record<string, string> = {
  free: "Free to use",
  freemium: "Free plan available",
  paid: "Paid plans",
  subscription: "Subscription pricing",
  one_time: "One-time purchase",
  open_source: "Free and open source",
  contact_sales: "Pricing on request",
};

/** "Notion is a connected workspace…" when the tagline starts with an article, otherwise "Name: tagline". */
export function nameLead(name: string, tagline: string): string {
  const t = tagline.trim();
  if (!t) return name;
  if (t.toLowerCase().startsWith(name.toLowerCase())) return t;
  const m = /^(A|An|The)\s/.exec(t);
  return m ? `${name} is ${t.charAt(0).toLowerCase()}${t.slice(1)}` : `${name}: ${t}`;
}

/** "works on the web, Windows and macOS, via API" from platform labels; "" when none are known. */
export function platformPhrase(labels: string[]): string {
  const api = labels.includes("API");
  const selfHosted = labels.includes("Self-hosted");
  const named: Record<string, string> = { Web: "the web", "Browser extension": "a browser extension" };
  const rest = labels.filter((l) => l !== "API" && l !== "Self-hosted").map((l) => named[l] ?? l);
  const list = rest.length > 5 ? [...rest.slice(0, 4), "more"] : rest;
  const extras = [api ? "via API" : "", selfHosted ? "can be self-hosted" : ""].filter(Boolean);
  if (list.length) return `works on ${listJoin(list)}${extras.length ? `, ${extras.join(", ")}` : ""}`;
  if (api) return `available via API${selfHosted ? " and can be self-hosted" : ""}`;
  return selfHosted ? "can be self-hosted" : "";
}

export interface SoftwareMetaInput {
  name: string;
  tagline: string;
  priceModel: string;
  /** Platform labels, e.g. ["Web", "Windows"]. */
  platforms: string[];
  /** Names of the editor-picked alternatives, in editorial order. */
  alternatives: string[];
}

/** The automatic meta description of a software profile, used when the editor has not set one. */
export function softwareAutoDescription(s: SoftwareMetaInput, max = DESC_MAX): string {
  const price = PRICE_PHRASES[s.priceModel] ?? "";
  const on = platformPhrase(s.platforms);
  const facts = [
    price && on ? `${price}; ${on}` : price || (on ? on.charAt(0).toUpperCase() + on.slice(1) : ""),
    price,
  ].filter(Boolean);
  const alts = s.alternatives;
  const altWordings = [
    alts.length >= 2 ? `Compare features, pricing and alternatives like ${alts[0]} and ${alts[1]}` : "",
    alts.length >= 1 ? `Compare features, pricing and alternatives like ${alts[0]}` : "",
    `Compare features, pricing and alternatives`,
    `See features and alternatives`,
  ].filter(Boolean);
  return composeDescription(nameLead(s.name, s.tagline), [facts, altWordings], max);
}

/** The meta description of a product's alternatives page, naming the editor-picked alternatives. */
export function alternativesDescription(name: string, alternatives: string[], year: number, max = DESC_MAX): string {
  if (!alternatives.length) return `Alternatives to ${name} that our editors have checked, with what each is best for.`;
  const lists = [alternatives, alternatives.slice(0, 3), alternatives.slice(0, 2)]
    .filter((l, i, all) => i === 0 || l.length < (all[i - 1]?.length ?? 0))
    .map((l) => (l.length < alternatives.length ? `${l.join(", ")} and more` : listJoin(l)));
  const leads = lists.map((l) => `The best ${name} alternatives in ${year}: ${l}`);
  const tails = [
    "Compare what each is best for, its pricing model and the trade-offs",
    "Compare what each is best for, pricing and trade-offs",
    "Compare pricing and trade-offs",
  ];
  const shortestTail = tails.at(-1) ?? "";
  const lead = leads.find((l) => l.length + 2 + shortestTail.length <= max) ?? leads.at(-1) ?? name;
  return composeDescription(lead, [tails], max);
}

/** Automatic title of an AI Tools category page: its exact name, plus the tools when that still fits. */
export function aiCategoryTitle(name: string, tools: string[], max = TITLE_MAX): string {
  const n = name.trim();
  return firstFit([`${n}: ${listJoin(tools)}`, `${n} Tools Compared`, `${n} Tools`], max, n);
}

/** Automatic meta description of an AI Tools category page, from its name and the tools it lists. */
export function aiCategoryDescription(name: string, tools: string[], max = DESC_MAX): string {
  const topic = name.trim();
  const list = listJoin(tools);
  const options = [
    `Compare ${tools.length} ${topic.toLowerCase()} tools: ${list}. See what each one does, how it is priced and the best alternatives.`,
    `Compare ${list} in ${topic}: what each tool does, how it is priced and its alternatives.`,
    `Compare ${list}: what each tool does and how it is priced.`,
  ];
  return options.find((o) => o.length <= max) ?? clip(options[options.length - 1] ?? "", max);
}

/** Automatic title and description of the AI Tools directory index. */
export function aiIndexTitle(categories: number): string {
  return categories > 1 ? `AI Tools Directory: ${categories} Categories` : "AI Tools Directory";
}
export function aiIndexDescription(categories: string[], max = DESC_MAX): string {
  const first = categories.slice(0, 3);
  const base = `Browse AI tools by task in ${categories.length} categories`;
  const options = [
    `${base}, from ${listJoin(first.map((c) => c.replace(/^AI /, "").toLowerCase()))} to more. Each tool links to its profile and alternatives.`,
    `${base}. Each tool links to its profile, pricing and alternatives.`,
  ];
  return options.find((o) => o.length <= max) ?? clip(options[1] ?? base, max);
}
