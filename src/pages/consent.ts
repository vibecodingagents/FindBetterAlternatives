import type { APIRoute } from "astro";
import { isSameOriginRequest } from "~/lib/auth/csrf";
import { CONSENT_COOKIE } from "~/lib/monetization/ads";

/** First-party consent choice for advertising cookies. Works without JavaScript (form POST → redirect back). */
export const POST: APIRoute = async ({ request, url, cookies, redirect }) => {
  if (!isSameOriginRequest(request, url)) return new Response("Cross-origin request blocked.", { status: 403 });
  const form = await request.formData();
  const choice = form.get("choice") === "granted" ? "granted" : "denied";
  const next = String(form.get("next") ?? "/");
  const safeNext = /^\/(?!\/)[^\\\s]*$/.test(next) && !next.startsWith("/admin") ? next : "/";
  cookies.set(CONSENT_COOKIE, choice, {
    path: "/",
    maxAge: 180 * 86_400,
    sameSite: "lax",
    secure: url.protocol === "https:",
    httpOnly: true,
  });
  return redirect(safeNext, 303);
};
