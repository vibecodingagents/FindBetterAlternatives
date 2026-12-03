import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { clickStatement, placementParam, resolveSoftwareOutbound } from "~/lib/monetization/outbound";
import { isBot } from "~/lib/monetization/common";

/** /go/{slug}/ → approved affiliate destination if active, otherwise the official website. Never from the query string. */
export const GET: APIRoute = async ({ params, request, url }) => {
  const out = await resolveSoftwareOutbound(env.DB, params.slug ?? "");
  if (!out) return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  if (!isBot(request.headers.get("user-agent"))) await clickStatement(env.DB, out, placementParam(url)).run();
  return new Response(null, {
    status: 302,
    headers: {
      Location: out.url,
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
      "Referrer-Policy": "no-referrer",
    },
  });
};
