-- Phase 3: atomic optimistic-concurrency guard and review fields on categories.

-- A batch inserts changes() of its guarded UPDATE here; a CHECK failure aborts and rolls back the whole
-- D1 batch, so a stale version can never partially apply relations, revisions or audit rows.
CREATE TABLE write_guards (
  ok INTEGER NOT NULL CHECK (ok = 1)
);

ALTER TABLE categories ADD COLUMN reviewed_by INTEGER REFERENCES users(id);
ALTER TABLE categories ADD COLUMN reviewed_at TEXT;
