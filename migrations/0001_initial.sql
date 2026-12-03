-- FindBetterAlternatives — initial schema (Phase 0 draft, reviewed before first apply)
-- Conventions: UTC ISO-8601 text timestamps; soft delete via deleted_at; optimistic locking via version;
-- status values: draft | in_review | approved | published | needs_update | archived

PRAGMA foreign_keys = ON;

-- ───────────────────────────── Identity ─────────────────────────────
CREATE TABLE users (
  id            INTEGER PRIMARY KEY,
  email         TEXT NOT NULL COLLATE NOCASE,
  display_name  TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('admin','publisher','reviewer','editor','monetization','viewer')),
  is_active     INTEGER NOT NULL DEFAULT 1,
  totp_secret_enc TEXT,
  mfa_enabled   INTEGER NOT NULL DEFAULT 0,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until  TEXT,
  last_login_at TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX users_email_uq ON users(email);

CREATE TABLE sessions (
  id           TEXT PRIMARY KEY,               -- sha256(token) hex; raw token only in cookie
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token   TEXT NOT NULL,
  mfa_passed   INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  user_agent   TEXT,
  ip_hash      TEXT
);
CREATE INDEX sessions_user_idx ON sessions(user_id);

CREATE TABLE rate_limits (
  bucket       TEXT PRIMARY KEY,               -- e.g. login:ip:<hash>
  count        INTEGER NOT NULL,
  window_start TEXT NOT NULL
);

-- ───────────────────────────── Media ─────────────────────────────
CREATE TABLE media (
  id          INTEGER PRIMARY KEY,
  r2_key      TEXT NOT NULL UNIQUE,
  filename    TEXT NOT NULL,
  mime        TEXT NOT NULL,
  bytes       INTEGER NOT NULL,
  width       INTEGER,
  height      INTEGER,
  alt_text    TEXT NOT NULL,
  rights_note TEXT,                            -- licence / permission source for logos & screenshots
  uploader_id INTEGER REFERENCES users(id),
  created_at  TEXT NOT NULL,
  deleted_at  TEXT
);

-- ───────────────────────────── Catalog ─────────────────────────────
CREATE TABLE categories (
  id               INTEGER PRIMARY KEY,
  slug             TEXT NOT NULL,
  name             TEXT NOT NULL,
  description      TEXT,
  intro_blocks     TEXT,                        -- JSON blocks
  parent_id        INTEGER REFERENCES categories(id),
  sort_order       INTEGER NOT NULL DEFAULT 0,
  seo_title        TEXT,
  seo_description  TEXT,
  noindex          INTEGER NOT NULL DEFAULT 0,
  status           TEXT NOT NULL DEFAULT 'draft',
  version          INTEGER NOT NULL DEFAULT 1,
  published_at     TEXT,
  created_by       INTEGER REFERENCES users(id),
  updated_by       INTEGER REFERENCES users(id),
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  deleted_at       TEXT
);
CREATE UNIQUE INDEX categories_slug_uq ON categories(slug) WHERE deleted_at IS NULL;
CREATE INDEX categories_status_idx ON categories(status);

CREATE TABLE software (
  id                 INTEGER PRIMARY KEY,
  slug               TEXT NOT NULL,
  name               TEXT NOT NULL,
  name_normalized    TEXT NOT NULL,
  domain_normalized  TEXT,                      -- dedup key; NULL when official_url blank
  tagline            TEXT,
  summary            TEXT,                      -- original editorial summary (plain text)
  body_blocks        TEXT,                      -- JSON blocks: use cases, features, pros/cons
  official_url       TEXT,
  logo_media_id      INTEGER REFERENCES media(id),
  primary_category_id INTEGER REFERENCES categories(id),
  price_model        TEXT NOT NULL DEFAULT 'unknown'
                       CHECK (price_model IN ('unknown','free','freemium','paid','subscription','one_time','open_source','contact_sales')),
  price_text         TEXT,                      -- verified only; hidden publicly when price_verified_at IS NULL
  price_verified_at  TEXT,
  license            TEXT,                      -- e.g. proprietary, MIT, AGPL-3.0
  is_open_source     INTEGER NOT NULL DEFAULT 0,
  self_hosted        INTEGER NOT NULL DEFAULT 0,
  platforms          TEXT NOT NULL DEFAULT '[]',-- JSON array: web, windows, macos, linux, ios, android, browser_extension, api
  source_urls        TEXT NOT NULL DEFAULT '[]',-- JSON array of evidence URLs
  last_verified_at   TEXT,
  needs_verification INTEGER NOT NULL DEFAULT 1,
  editorial_notes    TEXT,                      -- private, never rendered publicly
  review_checklist   TEXT NOT NULL DEFAULT '{}',-- JSON: {official_url, summary_original, pricing, platforms, alternatives, media_rights}
  reviewed_by        INTEGER REFERENCES users(id),
  reviewed_at        TEXT,
  seo_title          TEXT,
  seo_description    TEXT,
  noindex            INTEGER NOT NULL DEFAULT 0,
  status             TEXT NOT NULL DEFAULT 'draft',
  version            INTEGER NOT NULL DEFAULT 1,
  published_at       TEXT,
  import_job_id      INTEGER,
  created_by         INTEGER REFERENCES users(id),
  updated_by         INTEGER REFERENCES users(id),
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  deleted_at         TEXT
);
CREATE UNIQUE INDEX software_slug_uq ON software(slug) WHERE deleted_at IS NULL;
CREATE INDEX software_status_idx ON software(status, deleted_at);
CREATE INDEX software_name_norm_idx ON software(name_normalized);
CREATE INDEX software_domain_norm_idx ON software(domain_normalized);
CREATE INDEX software_category_idx ON software(primary_category_id);

CREATE TABLE software_categories (
  software_id INTEGER NOT NULL REFERENCES software(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  PRIMARY KEY (software_id, category_id)
);
CREATE INDEX software_categories_cat_idx ON software_categories(category_id);

CREATE TABLE features (
  id          INTEGER PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  description TEXT,
  category_id INTEGER REFERENCES categories(id)
);

CREATE TABLE software_features (
  software_id INTEGER NOT NULL REFERENCES software(id) ON DELETE CASCADE,
  feature_id  INTEGER NOT NULL REFERENCES features(id) ON DELETE CASCADE,
  support     TEXT NOT NULL CHECK (support IN ('yes','partial','no','paid_addon','unknown')),
  note        TEXT,
  source_url  TEXT,
  verified_at TEXT,
  PRIMARY KEY (software_id, feature_id)
);

CREATE TABLE alternatives (
  id                    INTEGER PRIMARY KEY,
  source_software_id    INTEGER NOT NULL REFERENCES software(id) ON DELETE CASCADE,
  candidate_software_id INTEGER NOT NULL REFERENCES software(id) ON DELETE CASCADE,
  editorial_rank        INTEGER NOT NULL DEFAULT 100,  -- editorial only; never influenced by promotions
  best_for              TEXT,
  rationale             TEXT NOT NULL,
  tradeoffs             TEXT,
  status                TEXT NOT NULL DEFAULT 'draft',
  reviewed_by           INTEGER REFERENCES users(id),
  reviewed_at           TEXT,
  version               INTEGER NOT NULL DEFAULT 1,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL,
  CHECK (source_software_id <> candidate_software_id)
);
CREATE UNIQUE INDEX alternatives_pair_uq ON alternatives(source_software_id, candidate_software_id);

CREATE TABLE comparisons (
  id              INTEGER PRIMARY KEY,
  slug            TEXT NOT NULL,                -- "{a}-vs-{b}", a < b alphabetically
  software_a_id   INTEGER NOT NULL REFERENCES software(id),
  software_b_id   INTEGER NOT NULL REFERENCES software(id),
  title           TEXT NOT NULL,
  summary         TEXT,
  verdict         TEXT,
  body_blocks     TEXT,                         -- JSON blocks incl. comparison_table
  source_urls     TEXT NOT NULL DEFAULT '[]',
  last_verified_at TEXT,
  seo_title       TEXT,
  seo_description TEXT,
  noindex         INTEGER NOT NULL DEFAULT 0,
  status          TEXT NOT NULL DEFAULT 'draft',
  version         INTEGER NOT NULL DEFAULT 1,
  published_at    TEXT,
  reviewed_by     INTEGER REFERENCES users(id),
  reviewed_at     TEXT,
  created_by      INTEGER REFERENCES users(id),
  updated_by      INTEGER REFERENCES users(id),
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  deleted_at      TEXT,
  CHECK (software_a_id <> software_b_id)
);
CREATE UNIQUE INDEX comparisons_slug_uq ON comparisons(slug) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX comparisons_pair_uq ON comparisons(software_a_id, software_b_id) WHERE deleted_at IS NULL;

-- Generic CMS pages: home, page (general/legal), guide, collection, sponsored
CREATE TABLE pages (
  id              INTEGER PRIMARY KEY,
  template        TEXT NOT NULL CHECK (template IN ('home','page','guide','collection','sponsored')),
  slug            TEXT NOT NULL,
  title           TEXT NOT NULL,
  excerpt         TEXT,
  body_blocks     TEXT NOT NULL DEFAULT '[]',
  featured_media_id INTEGER REFERENCES media(id),
  category_id     INTEGER REFERENCES categories(id),
  author_name     TEXT,
  seo_title       TEXT,
  seo_description TEXT,
  canonical_url   TEXT,
  og_media_id     INTEGER REFERENCES media(id),
  noindex         INTEGER NOT NULL DEFAULT 0,
  sponsor_disclosure TEXT,                      -- required when template = 'sponsored'
  status          TEXT NOT NULL DEFAULT 'draft',
  version         INTEGER NOT NULL DEFAULT 1,
  scheduled_at    TEXT,
  published_at    TEXT,
  reviewed_by     INTEGER REFERENCES users(id),
  reviewed_at     TEXT,
  created_by      INTEGER REFERENCES users(id),
  updated_by      INTEGER REFERENCES users(id),
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  deleted_at      TEXT
);
CREATE UNIQUE INDEX pages_template_slug_uq ON pages(template, slug) WHERE deleted_at IS NULL;
CREATE INDEX pages_status_idx ON pages(status, template);

CREATE TABLE redirects (
  id          INTEGER PRIMARY KEY,
  from_path   TEXT NOT NULL UNIQUE,
  to_path     TEXT NOT NULL,
  status_code INTEGER NOT NULL DEFAULT 301 CHECK (status_code IN (301,302,308)),
  created_by  INTEGER REFERENCES users(id),
  created_at  TEXT NOT NULL
);

-- ───────────────────────────── Monetization ─────────────────────────────
CREATE TABLE affiliate_links (
  id           INTEGER PRIMARY KEY,
  software_id  INTEGER NOT NULL REFERENCES software(id) ON DELETE CASCADE,
  partner      TEXT NOT NULL,                   -- affiliate network / programme name
  approved_url TEXT NOT NULL,
  button_label TEXT,
  disclosure   TEXT NOT NULL DEFAULT 'We may earn a commission from qualifying links.',
  active       INTEGER NOT NULL DEFAULT 0,
  partnership_verified_at TEXT,                 -- must be set to activate
  last_reviewed_at TEXT,
  version      INTEGER NOT NULL DEFAULT 1,
  created_by   INTEGER REFERENCES users(id),
  updated_by   INTEGER REFERENCES users(id),
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE UNIQUE INDEX affiliate_one_active_uq ON affiliate_links(software_id) WHERE active = 1;

CREATE TABLE advertisers (
  id            INTEGER PRIMARY KEY,
  name          TEXT NOT NULL,
  contact_email TEXT,
  notes         TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE TABLE promotion_campaigns (
  id               INTEGER PRIMARY KEY,
  advertiser_id    INTEGER NOT NULL REFERENCES advertisers(id),
  software_id      INTEGER REFERENCES software(id),
  placement        TEXT NOT NULL CHECK (placement IN ('home_feature','category_feature','sponsored_alternative','banner')),
  target_category_id INTEGER REFERENCES categories(id),
  target_software_id INTEGER REFERENCES software(id), -- for sponsored_alternative on /alternatives/{target}
  headline         TEXT NOT NULL,
  body             TEXT,
  creative_media_id INTEGER REFERENCES media(id),
  destination_url  TEXT NOT NULL,
  disclosure_label TEXT NOT NULL DEFAULT 'Sponsored',
  start_at         TEXT NOT NULL,
  end_at           TEXT NOT NULL,
  priority         INTEGER NOT NULL DEFAULT 0,
  status           TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','paused','ended','archived')),
  paid_status      TEXT NOT NULL DEFAULT 'unpaid' CHECK (paid_status IN ('unpaid','invoiced','paid','waived','refunded')),
  payment_reference TEXT,
  version          INTEGER NOT NULL DEFAULT 1,
  created_by       INTEGER REFERENCES users(id),
  updated_by       INTEGER REFERENCES users(id),
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  deleted_at       TEXT,
  CHECK (end_at > start_at)
);
CREATE INDEX promotions_live_idx ON promotion_campaigns(placement, status, start_at, end_at);

CREATE TABLE ad_slots (
  id               INTEGER PRIMARY KEY,
  placement_key    TEXT NOT NULL UNIQUE,        -- e.g. software_sidebar, list_inline, footer_banner
  label            TEXT NOT NULL,
  enabled          INTEGER NOT NULL DEFAULT 0,
  publisher_slot_id TEXT,                       -- data-ad-slot; never invented
  ad_format        TEXT NOT NULL DEFAULT 'auto',
  reserved_min_height INTEGER NOT NULL DEFAULT 250,
  updated_by       INTEGER REFERENCES users(id),
  updated_at       TEXT NOT NULL
);

-- Privacy-safe daily aggregates (no IP, no user identifiers)
CREATE TABLE click_stats (
  day          TEXT NOT NULL,                   -- YYYY-MM-DD UTC
  software_id  INTEGER NOT NULL DEFAULT 0,
  promotion_id INTEGER NOT NULL DEFAULT 0,
  link_type    TEXT NOT NULL CHECK (link_type IN ('official','affiliate','promotion')),
  placement    TEXT NOT NULL DEFAULT '',
  clicks       INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, software_id, promotion_id, link_type, placement)
);

CREATE TABLE impression_stats (
  day          TEXT NOT NULL,
  promotion_id INTEGER NOT NULL,
  placement    TEXT NOT NULL,
  impressions  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, promotion_id, placement)
);

-- ───────────────────────────── Governance ─────────────────────────────
CREATE TABLE revisions (
  id          INTEGER PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id   INTEGER NOT NULL,
  version     INTEGER NOT NULL,
  snapshot    TEXT NOT NULL,                    -- JSON of full record after save
  actor_id    INTEGER REFERENCES users(id),
  created_at  TEXT NOT NULL
);
CREATE INDEX revisions_entity_idx ON revisions(entity_type, entity_id, version);

CREATE TABLE audit_logs (
  id          INTEGER PRIMARY KEY,
  actor_id    INTEGER REFERENCES users(id),
  action      TEXT NOT NULL,                    -- create, update, submit, approve, reject, publish, unpublish, archive, delete, restore, login, ...
  entity_type TEXT,
  entity_id   INTEGER,
  summary     TEXT,
  ip_hash     TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX audit_entity_idx ON audit_logs(entity_type, entity_id);
CREATE INDEX audit_created_idx ON audit_logs(created_at);

CREATE TABLE site_settings (
  key        TEXT PRIMARY KEY,                  -- branding, navigation, footer, disclosures, adsense, consent, content_version
  value      TEXT NOT NULL,                     -- JSON
  version    INTEGER NOT NULL DEFAULT 1,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL
);

CREATE TABLE inquiries (
  id          INTEGER PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('submission','correction','advertising','contact')),
  name        TEXT,
  email       TEXT,
  subject_url TEXT,
  message     TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','in_progress','resolved','spam')),
  spam_score  REAL,
  created_at  TEXT NOT NULL,
  handled_by  INTEGER REFERENCES users(id),
  handled_at  TEXT
);

-- ───────────────────────────── Bulk import ─────────────────────────────
CREATE TABLE import_jobs (
  id             INTEGER PRIMARY KEY,
  filename       TEXT NOT NULL,
  file_sha256    TEXT NOT NULL,
  schema_version TEXT NOT NULL,
  status         TEXT NOT NULL CHECK (status IN ('previewed','approved','committing','completed','failed','cancelled')),
  total_rows     INTEGER NOT NULL DEFAULT 0,
  new_rows       INTEGER NOT NULL DEFAULT 0,
  duplicate_rows INTEGER NOT NULL DEFAULT 0,
  conflict_rows  INTEGER NOT NULL DEFAULT 0,
  invalid_rows   INTEGER NOT NULL DEFAULT 0,
  committed_rows INTEGER NOT NULL DEFAULT 0,
  created_by     INTEGER REFERENCES users(id),
  approved_by    INTEGER REFERENCES users(id),
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);

CREATE TABLE import_rows (
  id             INTEGER PRIMARY KEY,
  job_id         INTEGER NOT NULL REFERENCES import_jobs(id) ON DELETE CASCADE,
  line_number    INTEGER NOT NULL,              -- original CSV line (header = 1)
  raw            TEXT NOT NULL,                 -- JSON of raw cells
  normalized     TEXT,                          -- JSON after validation
  classification TEXT NOT NULL CHECK (classification IN ('new','duplicate','conflict','invalid')),
  messages       TEXT NOT NULL DEFAULT '[]',    -- JSON array of {field, message}
  match_software_id INTEGER REFERENCES software(id),
  committed      INTEGER NOT NULL DEFAULT 0,
  result_software_id INTEGER REFERENCES software(id),
  UNIQUE (job_id, line_number)
);
CREATE INDEX import_rows_job_idx ON import_rows(job_id, classification, committed);

-- Public full-text search: only published software is inserted (maintained by application on publish/unpublish)
CREATE VIRTUAL TABLE software_fts USING fts5(software_id UNINDEXED, name, tagline, summary, tokenize='unicode61 remove_diacritics 2');
