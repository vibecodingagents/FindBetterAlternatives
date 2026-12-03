import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { adsTxt, getAdsense } from "~/lib/monetization/ads";

/** Generated from the configured publisher ID; empty until an administrator enters a real one. */
export const GET: APIRoute = async () =>
  new Response(adsTxt(await getAdsense(env.DB)), {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
