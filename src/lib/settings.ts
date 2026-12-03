import { assertCan } from "./auth/permissions";
import { auditStatement } from "./audit";
import { ConflictError, ValidationError } from "./errors";
import { nowIso } from "./time";
import { safeHref } from "./validation";
import type { Actor } from "./content/store";

export interface LinkItem {
  label: string;
  href: string;
}
export interface FooterGroup {
  title: string;
  links: LinkItem[];
}
export interface Disclosures {
  affiliate: string;
  sponsored: string;
  editorial: string;
}

export interface SiteSettings {
  navigation: LinkItem[];
  footer: FooterGroup[];
  disclosures: Disclosures;
}

export const DEFAULT_SETTINGS: SiteSettings = {
  navigation: [
    { label: "Categories", href: "/categories/" },
    { label: "Free alternatives", href: "/free-alternatives/" },
    { label: "Open source", href: "/open-source/" },
  ],
  footer: [],
  disclosures: {
    affiliate:
      "Some links are affiliate links: we may earn a commission from qualifying purchases, at no extra cost to you. This never affects our editorial rankings.",
    sponsored:
      "Sponsored placements are paid for by the vendor and are always labeled. They are shown separately from our editorial recommendations.",
    editorial:
      "Profiles are written by our editors from official sources and checked on the date shown. We do not publish ratings or reviews we have not verified.",
  },
};

type Key = keyof SiteSettings;

export async function getSettings(db: D1Database): Promise<SiteSettings & { versions: Partial<Record<Key, number>> }> {
  const rows = (
    await db
      .prepare("SELECT key, value, version FROM site_settings WHERE key IN ('navigation','footer','disclosures')")
      .all<{ key: Key; value: string; version: number }>()
  ).results;
  const out: SiteSettings & { versions: Partial<Record<Key, number>> } = {
    ...structuredClone(DEFAULT_SETTINGS),
    versions: {},
  };
  for (const r of rows) {
    try {
      (out as unknown as Record<string, unknown>)[r.key] = JSON.parse(r.value);
      out.versions[r.key] = r.version;
    } catch {
      /* fall back to defaults on corrupt JSON */
    }
  }
  return out;
}

/** Parses "Label | /path/" lines. */
export function parseLinkLines(text: string, field: string): LinkItem[] {
  const out: LinkItem[] = [];
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const [label, href] = line.split("|").map((s) => s.trim());
    const safe = href ? safeHref(href) : null;
    if (!label || !safe || label.length > 60)
      throw new ValidationError({ [field]: `Line ${i + 1}: use "Label | /path/" or "Label | https://…".` });
    out.push({ label, href: safe });
  }
  if (out.length > 30) throw new ValidationError({ [field]: "At most 30 links." });
  return out;
}

/** Parses "Group | Label | /path/" lines into footer groups (order preserved). */
export function parseFooterLines(text: string): FooterGroup[] {
  const groups: FooterGroup[] = [];
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const [title, label, href] = line.split("|").map((s) => s.trim());
    const safe = href ? safeHref(href) : null;
    if (!title || !label || !safe)
      throw new ValidationError({ footer: `Line ${i + 1}: use "Group | Label | /path/".` });
    let g = groups.find((x) => x.title === title);
    if (!g) groups.push((g = { title, links: [] }));
    g.links.push({ label, href: safe });
  }
  return groups;
}

export async function saveSetting<K extends Key>(
  db: D1Database,
  key: K,
  value: SiteSettings[K],
  expectedVersion: number | undefined,
  actor: Actor,
): Promise<void> {
  assertCan(actor.role, "settings.manage");
  const now = nowIso();
  const json = JSON.stringify(value);
  const stmt =
    expectedVersion === undefined
      ? db
          .prepare("INSERT INTO site_settings (key, value, version, updated_by, updated_at) VALUES (?, ?, 1, ?, ?)")
          .bind(key, json, actor.id, now)
      : db
          .prepare(
            "UPDATE site_settings SET value = ?, version = version + 1, updated_by = ?, updated_at = ? WHERE key = ? AND version = ?",
          )
          .bind(json, actor.id, now, key, expectedVersion);
  try {
    await db.batch([
      stmt,
      db.prepare("INSERT INTO write_guards (ok) VALUES (changes())"),
      auditStatement(db, { actorId: actor.id, action: "settings.update", entityType: "settings", summary: key }),
      db.prepare("DELETE FROM write_guards"),
    ]);
  } catch (e) {
    if (
      e instanceof Error &&
      /CHECK constraint failed: (write_guards|ok = 1)|UNIQUE constraint failed: site_settings/.test(e.message)
    )
      throw new ConflictError();
    throw e;
  }
}
