import { genericFormEcho } from "../content/forms";
import { createRecord, getRecord, updateRecord, type Actor } from "../content/store";
import type { EntityType, Row } from "../content/entities";
import { int } from "../forms";
import { handleCommonOps } from "./entity-post";
import { toFailure } from "./result";

export interface EditState {
  message: string | null;
  error: string | null;
  errors: Record<string, string>;
  echo: Row | null;
  status: number;
  redirect?: string;
}

/**
 * Shared POST handling for category / comparison / page edit screens.
 * `parse` turns the form into validated values (may hit the DB, e.g. comparison canonicalisation).
 */
export async function handleEditPost(
  db: D1Database,
  type: EntityType,
  id: number,
  form: FormData,
  actor: Actor,
  parse: (form: FormData, current: Row) => Promise<Row>,
): Promise<EditState> {
  const state: EditState = { message: null, error: null, errors: {}, echo: null, status: 200 };
  const common = await handleCommonOps(db, type, id, form, actor);
  if (common.kind === "redirect") return { ...state, redirect: common.to };
  if (common.kind === "message") state.message = common.message;
  if (common.kind === "error") {
    state.error = common.failure.message;
    state.status = common.failure.status;
  }
  if (form.get("op") === "save") {
    const current = (await getRecord(db, type, id)) ?? {};
    try {
      await updateRecord(db, type, id, int(form, "version") ?? -1, await parse(form, current), actor);
      state.message = "Saved.";
    } catch (e) {
      const f = toFailure(e);
      state.errors = f.fieldErrors;
      state.error = f.message;
      state.status = f.status;
      state.echo = { ...genericFormEcho(form, current), version: current["version"] ?? null };
    }
  }
  return state;
}

export async function handleCreatePost(
  db: D1Database,
  type: EntityType,
  form: FormData,
  actor: Actor,
  parse: (form: FormData) => Promise<Row>,
  adminBase: string,
): Promise<EditState> {
  try {
    const id = await createRecord(db, type, await parse(form), actor);
    return {
      message: null,
      error: null,
      errors: {},
      echo: null,
      status: 303,
      redirect: `${adminBase}${id}/?created=1`,
    };
  } catch (e) {
    const f = toFailure(e);
    return { message: null, error: f.message, errors: f.fieldErrors, echo: genericFormEcho(form), status: f.status };
  }
}
