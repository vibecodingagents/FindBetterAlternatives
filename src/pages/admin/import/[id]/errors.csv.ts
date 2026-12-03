import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { deny, idParam, notFound } from "~/lib/admin/guard";
import { errorReportCsv, getJob } from "~/lib/import/jobs";

export const GET: APIRoute = async ({ params, locals }) => {
  const d = deny(locals.user?.role, "content.edit");
  if (d) return d;
  const id = idParam(params.id);
  const job = id ? await getJob(env.DB, id) : null;
  if (!id || !job) return notFound();
  return new Response(await errorReportCsv(env.DB, id), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="import-${id}-errors.csv"`,
    },
  });
};
