import type { APIRoute } from "astro";
import { deny } from "~/lib/admin/guard";
import { templateCsv } from "~/lib/import/jobs";
import { SCHEMA_VERSION } from "~/lib/import/schema";

export const GET: APIRoute = ({ locals }) => {
  const d = deny(locals.user?.role, "content.edit");
  if (d) return d;
  return new Response(templateCsv(), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="software-import-template-v${SCHEMA_VERSION}.csv"`,
    },
  });
};
