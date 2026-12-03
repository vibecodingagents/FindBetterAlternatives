/** Role → permission matrix (ADR-003). Enforced server-side on every request. */
export const ROLES = ["admin", "publisher", "reviewer", "editor", "monetization", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export type Permission =
  | "admin.read"
  | "content.edit"
  | "content.review"
  | "content.publish"
  | "monetization.manage"
  | "settings.manage"
  | "users.manage"
  | "content.restore"
  | "inquiries.manage";

const MATRIX: Record<Role, readonly Permission[]> = {
  admin: [
    "admin.read",
    "content.edit",
    "content.review",
    "content.publish",
    "monetization.manage",
    "settings.manage",
    "users.manage",
    "content.restore",
    "inquiries.manage",
  ],
  // Inquiries contain contact details, so read-only viewers do not get them.
  publisher: ["admin.read", "content.edit", "content.review", "content.publish", "inquiries.manage"],
  reviewer: ["admin.read", "content.edit", "content.review", "inquiries.manage"],
  editor: ["admin.read", "content.edit", "inquiries.manage"],
  monetization: ["admin.read", "monetization.manage", "inquiries.manage"],
  viewer: ["admin.read"],
};

export const ROLE_LABELS: Record<Role, string> = {
  admin: "Administrator",
  publisher: "Publisher",
  reviewer: "Reviewer",
  editor: "Editor",
  monetization: "Monetization manager",
  viewer: "Viewer (read-only)",
};

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

export function can(role: Role | null | undefined, permission: Permission): boolean {
  return !!role && MATRIX[role].includes(permission);
}

export class ForbiddenError extends Error {
  constructor(public readonly permission: Permission) {
    super(`You do not have permission to perform this action (${permission}).`);
    this.name = "ForbiddenError";
  }
}

export function assertCan(role: Role | null | undefined, permission: Permission): void {
  if (!can(role, permission)) throw new ForbiddenError(permission);
}
