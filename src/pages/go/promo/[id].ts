import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { clickStatement, placementParam, resolvePromotionOutbound } from "~/lib/monetization/outbound";
import { isBot } from "~/lib/monetization/common";

/** /go/promo/{id}/ → destination of a currently live promotion only; expired or unpaid campaigns 404. */
export const GET: APIRoute = async ({ params, request, url }) => {
  const id = /^\d{1,12}$/.test(params.id ?? "") ? Number(params.id) : 0;
  const out = id ? await resolvePromotionOutbound(env.DB, id) : null;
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
