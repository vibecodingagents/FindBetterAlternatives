-- Phase 7: TOTP replay protection, one-time recovery codes, and an internal note on inquiries.
ALTER TABLE users ADD COLUMN totp_last_step INTEGER;

CREATE TABLE mfa_recovery_codes (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash  TEXT NOT NULL,                     -- sha256 hex of the normalized code; the code itself is shown once
  used_at    TEXT
);
CREATE INDEX mfa_recovery_codes_user_idx ON mfa_recovery_codes(user_id);

ALTER TABLE inquiries ADD COLUMN internal_note TEXT;
CREATE INDEX inquiries_status_idx ON inquiries(status, created_at);
