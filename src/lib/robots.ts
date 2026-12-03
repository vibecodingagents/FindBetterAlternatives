import { isIndexable } from "./site";

/** Non-production environments block all crawling; production blocks private/utility paths only. */
export function buildRobotsTxt(appEnv: string, origin: string): string {
  if (!isIndexable(appEnv)) {
    return "User-agent: *\nDisallow: /\n";
  }
  return [
    "User-agent: *",
    "Disallow: /admin/",
    "Disallow: /api/",
    "Disallow: /preview/",
    "Disallow: /go/",
    "Disallow: /search/",
    "",
    `Sitemap: ${origin}/sitemap.xml`,
    "",
  ].join("\n");
}
