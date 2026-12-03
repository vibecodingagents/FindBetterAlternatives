-- Phase 4: job-level warnings (unknown columns, repeated file) and the last commit error for retry visibility.
ALTER TABLE import_jobs ADD COLUMN warnings TEXT NOT NULL DEFAULT '[]';
ALTER TABLE import_jobs ADD COLUMN last_error TEXT;
