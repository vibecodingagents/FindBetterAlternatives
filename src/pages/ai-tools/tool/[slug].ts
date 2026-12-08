import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { getSoftwareBySlug } from "~/lib/public/content";

/** /ai-tools/tool/{slug}/ → the tool's one canonical page, /software/{slug}/ (permanent). Unknown tools are 404. */
export const GET: APIRoute = async ({ params, rewrite }) => {
  const sw = await getSoftwareBySlug(env.DB, params.slug ?? "");
  if (!sw) return rewrite("/404/");
  return new Response(null, { status: 301, headers: { Location: `/software/${sw.slug}/` } });
};
