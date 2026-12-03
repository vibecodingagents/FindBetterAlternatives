import { ForbiddenError } from "../auth/permissions";
import { ConflictError, NotFoundError, ValidationError, WorkflowError } from "../errors";

export interface ActionFailure {
  message: string;
  fieldErrors: Record<string, string>;
  status: number;
}

/** Maps domain errors to a user-facing failure. Unknown errors are re-thrown (500) rather than hidden. */
export function toFailure(err: unknown): ActionFailure {
  if (err instanceof ValidationError)
    return { message: "Please fix the highlighted fields.", fieldErrors: err.fieldErrors, status: 422 };
  if (err instanceof ConflictError) return { message: err.message, fieldErrors: {}, status: 409 };
  if (err instanceof ForbiddenError) return { message: err.message, fieldErrors: {}, status: 403 };
  if (err instanceof WorkflowError) return { message: err.message, fieldErrors: {}, status: 422 };
  if (err instanceof NotFoundError) return { message: err.message, fieldErrors: {}, status: 404 };
  throw err;
}
