import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { isIndexable } from "~/lib/site";
import { sitemapEntries, sitemapXml } from "~/lib/public/content";

export const GET: APIRoute = async ({ site }) => {
  const origin = (site ?? new URL("https://findbetteralternatives.com")).origin;
  // Non-production environments are noindex; publish an empty sitemap there so nothing is advertised.
  const entries = isIndexable(env.APP_ENV) ? await sitemapEntries(env.DB) : [];
  return new Response(sitemapXml(origin, entries), {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=900" },
  });
};
