import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { buildRobotsTxt } from "~/lib/robots";

export const GET: APIRoute = ({ site }) => {
  const origin = (site ?? new URL("https://findbetteralternatives.com")).origin;
  return new Response(buildRobotsTxt(env.APP_ENV, origin), {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
};
