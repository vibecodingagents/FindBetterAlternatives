/**
 * Which links open in a new browser tab: anything that takes the visitor off this site — /go/ outbound
 * redirects (official sites, affiliate and sponsored links) and absolute http(s) URLs to other hosts.
 * Links within the site, including absolute URLs to our own domain, stay in the same tab.
 *
 * One rule for every public link — fixed templates and editor content (Markdown links, CTA buttons, "See more"),
 * so pages added through the admin behave the same as built-in ones.
 */
const OWN_HOSTS = new Set(["findbetteralternatives.com", "www.findbetteralternatives.com"]);

export const NEW_TAB_TEXT = "(opens in a new tab)";

export function opensInNewTab(href: string): boolean {
  if (href.startsWith("/go/")) return true;
  if (!/^https?:\/\//i.test(href)) return false;
  try {
    return !OWN_HOSTS.has(new URL(href).hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Attributes for a link: target/rel for new-tab links; `rel` extras (e.g. "sponsored") are kept. */
export function linkAttrs(href: string, rel?: string): { target?: "_blank"; rel?: string } {
  if (!opensInNewTab(href)) return rel ? { rel } : {};
  const parts = new Set((rel ?? "").split(/\s+/).filter(Boolean));
  parts.add("noopener");
  return { target: "_blank", rel: [...parts].join(" ") };
}
