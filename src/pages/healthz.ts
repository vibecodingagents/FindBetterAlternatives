import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";

/** Liveness + D1 connectivity probe for smoke tests. Exposes no data. */
export const GET: APIRoute = async () => {
  const db = await env.DB.prepare("SELECT 1 AS ok")
    .first<{ ok: number }>()
    .then((row) => (row?.ok === 1 ? "ok" : "error"))
    .catch(() => "error" as const);
  return Response.json(
    { status: db === "ok" ? "ok" : "degraded", env: env.APP_ENV, db },
    { status: db === "ok" ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
};
