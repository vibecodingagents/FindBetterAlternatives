import { z } from "zod";
import { safeHref, SLUG_RE } from "./validation";

/** Typed content blocks for every CMS page (ADR-004). Arbitrary HTML is never stored. */
const text = (max: number) => z.string().trim().min(1).max(max);
const optText = (max: number) => z.string().trim().max(max).optional();

const href = z
  .string()
  .trim()
  .refine((v) => safeHref(v) !== null, { message: "Use an internal path like /guides/x/ or an https:// URL." });

export const blockSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("heading"), level: z.union([z.literal(2), z.literal(3)]), text: text(200) }),
  z.object({ type: z.literal("rich_text"), markdown: text(20_000) }),
  z.object({
    type: z.literal("software_cards"),
    title: optText(200),
    slugs: z.array(z.string().regex(SLUG_RE, "Invalid software slug")).min(1).max(24),
    /** Optional "See more" target; without it the homepage links to the category most of these products are in. */
    more_href: href.optional(),
  }),
  z.object({
    type: z.literal("comparison_table"),
    caption: optText(200),
    columns: z.array(text(80)).min(2).max(6),
    rows: z
      .array(z.object({ label: text(120), cells: z.array(z.string().trim().max(300)) }))
      .min(1)
      .max(60),
  }),
  z.object({
    type: z.literal("faq"),
    items: z
      .array(z.object({ q: text(300), a: text(3000) }))
      .min(1)
      .max(30),
  }),
  z.object({
    type: z.literal("cta"),
    label: text(80),
    href,
    style: z.enum(["primary", "secondary"]).default("primary"),
  }),
  z.object({ type: z.literal("callout"), tone: z.enum(["info", "warning"]).default("info"), markdown: text(2000) }),
  z.object({
    type: z.literal("image"),
    media_id: z.coerce.number().int().positive({ message: "Choose an image from the media library (its # number)." }),
    alt: optText(300),
    caption: optText(300),
  }),
  z.object({
    type: z.literal("inquiry_form"),
    kind: z.enum(["contact", "submission", "correction", "advertising"]).default("contact"),
    title: optText(120),
  }),
]);

export type Block = z.infer<typeof blockSchema>;
export const BLOCK_TYPES = [
  "heading",
  "rich_text",
  "software_cards",
  "comparison_table",
  "faq",
  "cta",
  "callout",
  "image",
  "inquiry_form",
] as const;

export const blocksSchema = z
  .array(blockSchema)
  .max(100)
  .superRefine((blocks, ctx) => {
    blocks.forEach((b, i) => {
      if (b.type === "comparison_table") {
        b.rows.forEach((r, j) => {
          if (r.cells.length !== b.columns.length - 1)
            ctx.addIssue({
              code: "custom",
              path: [i, "rows", j],
              message: `Table row "${r.label}" needs ${b.columns.length - 1} cells.`,
            });
        });
      }
    });
  });

export type BlocksResult = { ok: true; blocks: Block[] } | { ok: false; error: string };

/** Parses the editor's JSON. Errors name the block number so editors can find them. */
export function parseBlocks(json: string | null | undefined): BlocksResult {
  if (!json || !json.trim()) return { ok: true, blocks: [] };
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { ok: false, error: "Content blocks are not valid JSON." };
  }
  const res = blocksSchema.safeParse(raw);
  if (res.success) return { ok: true, blocks: res.data };
  const issue = res.error.issues[0];
  const idx = typeof issue?.path[0] === "number" ? `Block ${issue.path[0] + 1}: ` : "";
  return { ok: false, error: `${idx}${issue?.message ?? "Invalid content blocks."}` };
}

/** Reads stored blocks defensively; anything invalid in the DB renders as nothing rather than crashing. */
export function readBlocks(json: string | null | undefined): Block[] {
  const r = parseBlocks(json);
  return r.ok ? r.blocks : [];
}

export function mediaIdsIn(blocks: Block[]): number[] {
  return [...new Set(blocks.flatMap((b) => (b.type === "image" ? [b.media_id] : [])))];
}

export function softwareSlugsIn(blocks: Block[]): string[] {
  return [...new Set(blocks.flatMap((b) => (b.type === "software_cards" ? b.slugs : [])))];
}
