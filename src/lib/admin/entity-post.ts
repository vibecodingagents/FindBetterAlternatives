import { int, str } from "../forms";
import { isAction, TRANSITIONS } from "../workflow";
import { softDeleteRecord, transitionRecord, type Actor } from "../content/store";
import { ENTITIES, type EntityType } from "../content/entities";
import { toFailure, type ActionFailure } from "./result";

export type PostOutcome =
  | { kind: "none" }
  | { kind: "message"; message: string }
  | { kind: "redirect"; to: string }
  | { kind: "error"; failure: ActionFailure };

/** Handles the shared POST operations on any entity edit screen: workflow actions and delete. */
export async function handleCommonOps(
  db: D1Database,
  type: EntityType,
  id: number,
  form: FormData,
  actor: Actor,
): Promise<PostOutcome> {
  const op = str(form, "op");
  const version = int(form, "version") ?? -1;
  try {
    if (op === "workflow") {
      const action = str(form, "action");
      if (!isAction(action)) return { kind: "message", message: "Unknown action." };
      const to = await transitionRecord(db, type, id, version, action, actor);
      return { kind: "message", message: `${TRANSITIONS[action].label}: done. Status is now ${to.replace("_", " ")}.` };
    }
    if (op === "delete") {
      await softDeleteRecord(db, type, id, version, actor);
      return { kind: "redirect", to: `${ENTITIES[type].adminBase}?deleted=1` };
    }
  } catch (e) {
    return { kind: "error", failure: toFailure(e) };
  }
  return { kind: "none" };
}
