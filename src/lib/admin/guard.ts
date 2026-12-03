import { can, type Permission, type Role } from "../auth/permissions";
import type { SessionRecord, SessionUser } from "../auth/session";

/** Admin pages run behind the auth middleware; this narrows the types and fails loudly if that invariant breaks. */
export function requireAuth(locals: App.Locals): { user: SessionUser; session: SessionRecord } {
  if (!locals.user || !locals.session) throw new Error("Unauthenticated request reached an admin page.");
  return { user: locals.user, session: locals.session };
}

/** Returns a 403 response when the role lacks the permission, otherwise null. Use: `const d = deny(...); if (d) return d;` */
export function deny(role: Role | undefined, permission: Permission): Response | null {
  if (can(role, permission)) return null;
  return new Response("403 Forbidden: your role does not allow this action.", {
    status: 403,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

export const notFound = (): Response =>
  new Response("404 Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });

/** Parses a positive integer route param. */
export function idParam(value: string | undefined): number | null {
  return value && /^\d{1,12}$/.test(value) ? Number(value) : null;
}

export const fmt = (iso: string | null | undefined): string =>
  iso ? `${iso.replace("T", " ").slice(0, 16)} UTC` : "—";
