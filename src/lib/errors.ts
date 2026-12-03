export class ValidationError extends Error {
  constructor(public readonly fieldErrors: Record<string, string>) {
    super(Object.values(fieldErrors).join(" "));
    this.name = "ValidationError";
  }
}

/** Optimistic-concurrency failure: the record changed since the editor loaded it. */
export class ConflictError extends Error {
  constructor(
    message = "This record was changed by someone else since you opened it. Reload and re-apply your edits.",
  ) {
    super(message);
    this.name = "ConflictError";
  }
}

export class NotFoundError extends Error {
  constructor(message = "Not found.") {
    super(message);
    this.name = "NotFoundError";
  }
}

export class WorkflowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkflowError";
  }
}
