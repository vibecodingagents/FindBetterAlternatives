import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { actorFrom } from "~/lib/admin/actor";
import { deny, idParam, notFound } from "~/lib/admin/guard";
import { toFailure } from "~/lib/admin/result";
import { commitBatch } from "~/lib/import/jobs";

/** JSON endpoint used by the progress script: commits one batch per request (bounded Worker execution). */
export const POST: APIRoute = async ({ params, locals, request }) => {
  const d = deny(locals.user?.role, "content.edit");
  if (d) return d;
  const id = idParam(params.id);
  if (!id) return notFound();
  try {
    const r = await commitBatch(env.DB, id, await actorFrom(locals, request));
    return Response.json(r);
  } catch (e) {
    const f = toFailure(e);
    return Response.json({ error: f.message }, { status: f.status });
  }
};
