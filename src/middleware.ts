import { defineMiddleware } from "astro:middleware";
import { env } from "cloudflare:workers";
import { applySecurityHeaders } from "~/lib/security-headers";
import { isIndexable } from "~/lib/site";

export const onRequest = defineMiddleware(async (context, next) => {
  const response = await next();
  applySecurityHeaders(response.headers);

  const path = context.url.pathname;
  const isPrivate = path.startsWith("/admin") || path.startsWith("/api/admin") || path.startsWith("/preview");
  if (isPrivate || !isIndexable(env.APP_ENV)) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  if (isPrivate) {
    response.headers.set("Cache-Control", "private, no-store");
  }
  return response;
});
