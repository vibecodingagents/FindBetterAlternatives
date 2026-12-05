import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { actorFrom } from "~/lib/admin/actor";
import { deny } from "~/lib/admin/guard";
import { toFailure } from "~/lib/admin/result";
import { fetchLogoBatch } from "~/lib/content/logo-fetch";

/** JSON endpoint for the "Fetch logos" progress script: one small batch per request (bounded outbound fetches). */
export const POST: APIRoute = async ({ locals, request, url }) => {
  const d = deny(locals.user?.role, "content.edit");
  if (d) return d;
  const after = Number(url.searchParams.get("after") ?? 0);
  const draftsOnly = url.searchParams.get("drafts") !== "0";
  try {
    const r = await fetchLogoBatch(env.DB, env.MEDIA, await actorFrom(locals, request), {
      afterId: Number.isSafeInteger(after) && after > 0 ? after : 0,
      draftsOnly,
      fetcher: (u, i) => fetch(u, i),
    });
    return Response.json(r);
  } catch (e) {
    const f = toFailure(e);
    return Response.json({ error: f.message }, { status: f.status });
  }
};
