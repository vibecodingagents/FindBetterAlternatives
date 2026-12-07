import { safeHref } from "./validation";
import { NEW_TAB_TEXT, opensInNewTab } from "./links";

/**
 * Restricted Markdown → HTML (ADR-004). Escape-first: the input is HTML-escaped before any formatting
 * is applied, so no author-supplied markup or script can survive. Supported: paragraphs, "- " lists,
 * "1. " lists, **bold**, *italic*, `code`, [text](https://… or /path/). Headings are separate blocks.
 */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function inline(escaped: string): string {
  // Links: text and URL are already escaped; the URL is validated after un-escaping &amp;.
  let out = escaped.replace(/\[([^\]]{1,200})\]\(([^)\s]{1,500})\)/g, (_m, text: string, rawUrl: string) => {
    const href = safeHref(rawUrl.replace(/&amp;/g, "&"));
    if (!href) return text;
    // Links off the site open in a new tab, marked visibly (↗) and for screen readers (see lib/links.ts).
    if (opensInNewTab(href)) {
      return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener">${text}<span aria-hidden="true">&nbsp;↗</span><span class="sr-only"> ${NEW_TAB_TEXT}</span></a>`;
    }
    return `<a href="${escapeHtml(href)}">${text}</a>`;
  });
  out = out.replace(/`([^`]{1,200})`/g, "<code>$1</code>");
  out = out.replace(/\*\*([^*]{1,500})\*\*/g, "<strong>$1</strong>");
  out = out.replace(/(^|[^*])\*([^*\s][^*]{0,500})\*/g, "$1<em>$2</em>");
  return out;
}

export function renderMarkdown(source: string): string {
  const blocks = source
    .replace(/\r\n?/g, "\n")
    .trim()
    .split(/\n{2,}/);
  const html: string[] = [];
  for (const block of blocks) {
    if (!block.trim()) continue;
    const lines = block.split("\n");
    if (lines.every((l) => /^\s*[-*]\s+/.test(l))) {
      html.push(
        `<ul>${lines.map((l) => `<li>${inline(escapeHtml(l.replace(/^\s*[-*]\s+/, "")))}</li>`).join("")}</ul>`,
      );
    } else if (lines.every((l) => /^\s*\d+[.)]\s+/.test(l))) {
      html.push(
        `<ol>${lines.map((l) => `<li>${inline(escapeHtml(l.replace(/^\s*\d+[.)]\s+/, "")))}</li>`).join("")}</ol>`,
      );
    } else {
      html.push(`<p>${lines.map((l) => inline(escapeHtml(l))).join("<br>")}</p>`);
    }
  }
  return html.join("\n");
}

/** Plain-text excerpt for meta descriptions. */
export function markdownToText(source: string, max = 160): string {
  const text = source
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*`]/g, "")
    .replace(/^\s*([-*]|\d+[.)])\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}
