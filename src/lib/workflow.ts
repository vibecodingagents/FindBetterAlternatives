import { can, type Permission, type Role } from "./auth/permissions";

/** Publication state machine shared by every editorial content type (ADR-002). */
export const STATUSES = ["draft", "in_review", "approved", "published", "needs_update", "archived"] as const;
export type Status = (typeof STATUSES)[number];

/** Statuses visible to the public (needs_update stays live until unpublished). */
export const PUBLIC_STATUSES: readonly Status[] = ["published", "needs_update"];
export const PUBLIC_STATUS_SQL = "('published','needs_update')";

export const ACTIONS = ["submit", "approve", "reject", "publish", "unpublish", "flag", "archive", "unarchive"] as const;
export type WorkflowAction = (typeof ACTIONS)[number];

interface TransitionRule {
  from: readonly Status[];
  to: Status;
  permission: Permission;
  label: string;
}

export const TRANSITIONS: Record<WorkflowAction, TransitionRule> = {
  submit: { from: ["draft"], to: "in_review", permission: "content.edit", label: "Submit for review" },
  approve: { from: ["in_review"], to: "approved", permission: "content.review", label: "Approve" },
  reject: { from: ["in_review", "approved"], to: "draft", permission: "content.review", label: "Return to draft" },
  publish: { from: ["approved", "needs_update"], to: "published", permission: "content.publish", label: "Publish" },
  // Unpublishing keeps the editorial approval so it can be re-published in one click; it is never public in `approved`.
  unpublish: { from: ["published", "needs_update"], to: "approved", permission: "content.publish", label: "Unpublish" },
  flag: { from: ["published"], to: "needs_update", permission: "content.edit", label: "Flag as needs update" },
  archive: {
    from: ["draft", "in_review", "approved", "published", "needs_update"],
    to: "archived",
    permission: "content.publish",
    label: "Archive",
  },
  unarchive: { from: ["archived"], to: "draft", permission: "content.publish", label: "Restore to draft" },
};

export function isStatus(v: unknown): v is Status {
  return typeof v === "string" && (STATUSES as readonly string[]).includes(v);
}

export function isAction(v: unknown): v is WorkflowAction {
  return typeof v === "string" && (ACTIONS as readonly string[]).includes(v);
}

export const isPublicStatus = (s: string): boolean => (PUBLIC_STATUSES as readonly string[]).includes(s);

export type TransitionPlan = { ok: true; to: Status } | { ok: false; reason: string };

export function planTransition(current: string, action: WorkflowAction, role: Role): TransitionPlan {
  const rule = TRANSITIONS[action];
  if (!isStatus(current) || !rule.from.includes(current))
    return { ok: false, reason: `Cannot "${rule.label}" a record that is ${current.replace("_", " ")}.` };
  if (!can(role, rule.permission)) return { ok: false, reason: `Your role cannot "${rule.label}".` };
  return { ok: true, to: rule.to };
}

/** Actions the role may perform from the current status (drives the admin buttons). */
export function availableActions(current: string, role: Role): WorkflowAction[] {
  return ACTIONS.filter((a) => planTransition(current, a, role).ok);
}

/**
 * Saving a live record changes the public page immediately, so it needs publish rights.
 * Editors can still edit anything that is not live.
 */
export function editPermissionFor(status: string): Permission {
  return isPublicStatus(status) ? "content.publish" : "content.edit";
}
