import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { revokeSession, sessionCookieName } from "~/lib/auth/session";
import { audit } from "~/lib/audit";

export const POST: APIRoute = async ({ locals, cookies, url, redirect }) => {
  if (locals.session) {
    await revokeSession(env.DB, locals.session.id);
    await audit(env.DB, { actorId: locals.user?.id ?? null, action: "auth.logout" });
  }
  cookies.delete(sessionCookieName(url.protocol === "https:"), { path: "/" });
  return redirect("/admin/login/", 303);
};
