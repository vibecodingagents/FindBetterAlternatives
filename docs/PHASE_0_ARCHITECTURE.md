# Phase 0 — Architecture Decisions, Schema and Backlog

**Status:** proposed for owner approval · **Date:** 2026-12-03 · **Branch:** `claude/brave-clarke-jwgghd`

This document is the Phase 0 deliverable required by `CLAUDE.md` and `docs/ROADMAP.md`. It records the
architecture decisions (ADRs), the database schema (`migrations/0001_initial.sql`, not yet applied
anywhere), the phase backlog and the open questions that need an owner decision.

Nothing has been deployed. No Cloudflare resources have been created.

---

## ADR-001 — Publishing strategy: SSR on Workers + D1 for all CMS content

**Decision.** Use Astro in server output mode with the `@astrojs/cloudflare` adapter. Every public page whose
content comes from the CMS (software, alternatives, comparisons, categories, guides, collections, general/legal
pages, homepage sections, navigation, footer) is rendered on request from D1. We do **not** use a rebuild-on-publish flow.

**Why.** `FINAL_HANDOFF.md` requires that every public page type be addable and editable in `/admin` and become
visible immediately on publish without Git changes, and that promotions start and expire on schedule. Only SSR
satisfies all of that with one publishing lifecycle. The docs explicitly warn against mixing the two strategies.

**Consequences.**
- Only content-free assets (CSS, JS, fonts, icons) are static. The legal pages are also CMS records, so they are SSR too.
- **Caching:** V1 reads D1 on each request (D1 reads are single-digit milliseconds in the same region). HTML gets
  `Cache-Control: public, max-age=0, s-maxage=60, stale-while-revalidate=300` for anonymous visitors only.
  On publish/unpublish we bump a `content_version` value in `site_settings`, and the edge Cache API key includes it.
  That way, invalidation never relies on per-colo purges. Admin, preview, and any response that sets cookies are `private, no-store`.
- **Sitemap and search:** both are generated from D1 at request time, so they are updated when publish commits. No separate rebuild is needed.

## ADR-002 — Database: Cloudflare D1, normalized schema, revisioned records

- One migration directory (`migrations/`) applied with `wrangler d1 migrations apply` per environment.
- All timestamps are stored as **UTC ISO-8601 text**. Campaign scheduling compares `start_at <= now < end_at` in SQL on every public read.
- Every editorial table has: `status`, `version` (integer, optimistic concurrency), `created_at`, `updated_at`,
  `created_by`, `updated_by`, `deleted_at` (soft delete), and review fields where relevant.
- `revisions` stores a JSON snapshot of the record after every save. Snapshots enable history, diffs and rollback.
- `audit_logs` stores every mutation (actor, action, entity, entity id, summary, IP hash, timestamp).
- Updates use `UPDATE ... WHERE id = ? AND version = ?`. Zero affected rows returns HTTP 409 Conflict.
  This satisfies "concurrent edits cannot silently overwrite each other".
- Slugs are unique per type among non-deleted rows (partial unique indexes). A slug change writes to `redirects`.
- Search is V1 `LIKE` over indexed normalized columns plus an FTS5 table (`software_fts`) kept in sync on publish.
  Only published rows are inserted into FTS, so drafts can never leak into public search.

### Publication state machine (all content types)

```
draft ──submit──▶ in_review ──approve──▶ approved ──publish──▶ published
  ▲                  │ reject                │                    │ unpublish
  └──────────────────┴───────────────────────┘◀───────────────────┘
published ──flag──▶ needs_update (still public until unpublished)     any ──archive──▶ archived
```

- `draft`, `in_review`, `approved` and `archived` rows are **never** returned by public queries, sitemap, search, or public APIs.
- Publish is allowed only from `approved`, or from `needs_update` (a re-publish after edits). Publish is idempotent:
  publishing an already-published record is a no-op that logs nothing new.
- Import always creates `draft`. Nothing is ever mass-published on import.

## ADR-003 — Admin authentication, sessions, CSRF and roles

**Decision.** Implement first-party authentication inside the Worker, without a third-party auth SaaS:

- **Passwords:** PBKDF2-SHA-256 through WebCrypto, 100,000 iterations (the Workers runtime maximum), and a per-user 16-byte salt.
  Hash format is versioned so that we can migrate the algorithm later.
- **Sessions:** a 32-byte random token goes in a `__Host-fba_session` cookie (`HttpOnly; Secure; SameSite=Strict; Path=/`).
  Only the SHA-256 hash of the token is stored in D1. Sessions have an idle timeout of 12h and an absolute timeout of 7d.
  Users can revoke sessions per session or all at once, and sessions rotate on login.
- **MFA:** TOTP (RFC 6238). It is optional for editors and can be enforced for admins with a site setting.
  The TOTP secret is encrypted with AES-GCM using a key from a Worker secret.
- **CSRF:** `SameSite=Strict` cookie, plus an `Origin`/`Sec-Fetch-Site` check on every non-GET request,
  plus a per-session synchronizer token in every form and in the `X-CSRF-Token` header for fetch calls.
- **Rate limits:** login and public forms are limited per IP hash and per account, in a D1 `rate_limits` table.
  A Cloudflare WAF rate-limit rule is recommended in production.
- **Bootstrap:** there are no default credentials. The first admin is created with `npm run admin:create`.
  This script hashes the password locally and prints the SQL to run with `wrangler d1 execute`.
- **Defense in depth (recommended for production):** put Cloudflare Access (Zero Trust) in front of `/admin/*`
  in addition to the application login.
- **Account recovery:** V1 is admin-initiated reset, so no email provider is needed. Self-service email reset waits until an email provider is chosen.

**Roles and permissions** (enforced in server code on every request; the UI only hides what the server already forbids):

| Permission | admin | publisher | reviewer | editor | monetization | viewer |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| read admin / reports | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| create / edit content, import CSV (as drafts) | ✓ | ✓ | ✓ | ✓ | | |
| submit for review | ✓ | ✓ | ✓ | ✓ | | |
| approve / reject | ✓ | ✓ | ✓ | | | |
| publish / unpublish / archive | ✓ | ✓ | | | | |
| affiliate links, promotions, ad slots | ✓ | | | | ✓ | |
| site settings, users, roles, restore deleted | ✓ | | | | | |

## ADR-004 — Content model and URL scheme

Canonical URLs (trailing slash, lowercase, no duplicates):

| Type | URL | Source table |
|---|---|---|
| Homepage | `/` | `pages` (template `home`) + `site_settings` |
| Software profile | `/software/{slug}/` | `software` |
| Alternatives | `/alternatives/{slug}/` | `software` + `alternatives` |
| Comparison | `/compare/{a}-vs-{b}/` | `comparisons` |
| Category index / detail | `/categories/`, `/categories/{slug}/` | `categories` |
| Guide / article | `/guides/{slug}/` | `pages` (template `guide`) |
| Collection | `/collections/{slug}/` plus `/free-alternatives/` and `/open-source/` | `pages` (template `collection`) |
| General / legal page | `/{slug}/` (e.g. `/about/`, `/privacy/`) | `pages` (template `page`) |
| Sponsored destination | `/sponsored/{slug}/` | `pages` (template `sponsored`) |
| Search | `/search/?q=` (`noindex`) | FTS |
| Outbound click | `/go/{software-slug}/` (`noindex`, 302 to a DB-stored URL only) | `software`, `affiliate_links` |

The `/free-alternatives/` and `/open-source/` routes are collections with reserved slugs, so editors can rewrite them freely.
Comparison slugs are stored. Canonical ordering is alphabetical by software slug, and the reverse order 301-redirects.

**"Add New Page"** = pick a template (`page`, `guide`, `collection`, `sponsored`) and then edit typed **blocks**:
`heading`, `rich_text` (restricted Markdown, sanitized on render), `software_cards`, `comparison_table`, `faq`,
`image`, `cta`, `callout`. Blocks are validated with a zod schema on save and rendered by typed Astro components.
Arbitrary HTML and script are never stored or rendered.

## ADR-005 — Bulk CSV import (V1 release blocker)

- Tables: `import_jobs` (file hash, counts, status, actor) and `import_rows` (line number, raw JSON, normalized JSON,
  classification, messages, resulting software id).
- **Flow:** upload (≤ 500 rows, ≤ 1 MB, UTF-8 with or without BOM) → parse and validate → **dry-run preview** classifies each row as
  `new`, `duplicate` (an exact match of an existing record, so the commit skips it), `conflict` (a partial match or
  ambiguous collision, never auto-merged, and needs an editor decision), or `invalid` (line-specific errors) → downloadable error CSV
  that keeps original line numbers → admin approves → commit in batches of 50 rows per request. The client loops, and every batch
  is one D1 `batch()` transaction. A job can be resumed because each row records its own committed state.
- **Dedup keys:** slug, normalized registrable domain of `official_url` (`www.` stripped, lowercased, path ignored
  except for known multi-product hosts such as `adobe.com/products/*` and `microsoft.com/*`), and normalized name
  (lowercased, punctuation and spaces removed, common suffixes like "app" and "inc" stripped).
- **Idempotence:** re-importing the same file or rows creates zero records. Existing records are never overwritten by an import.
  A changed value is reported as a `conflict` that shows a field-level diff for manual handling. Curated text, rankings,
  affiliate fields and promotion fields are never touched by import.
- A blank `official_url` is allowed and flags the record `needs verification`. A non-`http(s)` URL is invalid.
- Seed import: `data/seed-products.csv` goes through the same pipeline, both from the admin UI and from a `npm run seed:import`
  script that calls the same library code. Expected result: **100 drafts, 0 published**.
- Category mapping: an unknown seed category creates a **draft** category. Editors can then merge overlaps
  (e.g. "Development" and "Developer & website building") before publishing.

## ADR-006 — Monetization

- **Outbound buttons** always link to `/go/{slug}/`. The Worker looks up the destination: the active approved affiliate link
  if present, otherwise `official_url`. It records an aggregated click and redirects (302). Because the URL never comes
  from the query string, open redirects are impossible. Affiliate and sponsored links get `rel="sponsored noopener noreferrer"`,
  and organic official links get `rel="noopener"`.
- **Click and impression metrics** are daily aggregate counters (`click_stats`, `impression_stats`) keyed by
  date, software, promotion and link type. No IP addresses or user identifiers are stored. Bot user agents are excluded.
  Impressions are counted server-side once per render. This method is documented as approximate.
- **Promotions** are shown only when `status='active' AND paid_status IN ('paid','waived') AND start_at <= now < end_at`.
  That check runs in SQL on each request. Each placement has a maximum number of slots, and every unit is labeled "Sponsored".
  Promotions are always rendered in their own labeled module, never interleaved into editorial ranked lists.
- **AdSense** slots are stored in `ad_slots`. The script is injected only when ads are enabled globally, a valid
  `ca-pub-` publisher ID is set, and the visitor has granted advertising consent. Space is reserved to avoid layout shift.
  `ads.txt` is served dynamically from the configured publisher ID and is empty until one is set.
  **EEA/UK traffic requires a Google-certified CMP** for personalized ads. V1 ships a first-party consent banner and
  non-personalized defaults. A certified CMP is listed as a pre-AdSense launch gate.

## ADR-007 — Media

R2 bucket `fba-media`. Uploads go through an authenticated admin endpoint only. The endpoint uses magic-byte sniffing
(PNG, JPEG, WebP, GIF, AVIF; **no SVG** because of script risk), a size limit of 5 MB, a random key, and required alt text.
Files are served from `/media/{key}` with `Content-Type` taken from the DB, `X-Content-Type-Options: nosniff`, and a long cache.
The record also stores a rights/source note, because screenshots and logos need permission.

## ADR-008 — Frontend

Astro components and Tailwind v4 are the default. React islands are used only where interaction is required:
the block editor, the import preview table, and the comparison picker. Public pages ship almost no JS
(search is a form GET, and filters are links or GET forms). Pages must meet WCAG 2.2 AA:
skip link, visible focus, semantic landmarks, labeled controls and sufficient contrast.

## ADR-009 — Testing and CI

- `npm run lint` (ESLint + Prettier check), `npm run typecheck` (`astro check` + `tsc --noEmit`, strict),
  `npm test` (Vitest unit tests; integration tests run against a real local D1 through Miniflare), `npm run build`,
  and `npm run test:e2e` (Playwright against `wrangler dev` with a local D1, covering public routes and admin flows).
- GitHub Actions runs lint, typecheck, test and build on every PR. Deployment is a separate, manually approved workflow.

## ADR-010 — Environments and deployment

`wrangler.jsonc` defines `local`, `staging` and `production`, each with its own D1 database and R2 bucket. Resource IDs are
filled in once a Cloudflare account is connected. Secrets (`SESSION_SECRET`, `TOTP_ENC_KEY`) are set with
`wrangler secret put`. They are never committed and never exposed to the client. Production deploys and production
migrations require explicit owner approval (`CLAUDE.md` rule 11).

---

## Schema

See `migrations/0001_initial.sql`. Tables: `users`, `sessions`, `rate_limits`, `categories`, `software`,
`software_categories`, `features`, `software_features`, `alternatives`, `comparisons`, `pages`, `redirects`, `media`,
`affiliate_links`, `advertisers`, `promotion_campaigns`, `ad_slots`, `click_stats`, `impression_stats`, `revisions`,
`audit_logs`, `site_settings`, `inquiries`, `import_jobs`, `import_rows`, `software_fts`.

## Backlog by phase

| Phase | Scope | Exit gate |
|---|---|---|
| **0** | This document, the draft schema, open questions | Owner approval |
| **1** | Astro 7 + Cloudflare adapter, strict TS, Tailwind 4, ESLint/Prettier, Vitest, CI, wrangler envs, app shell, `/healthz` | lint/typecheck/test/build green |
| **2** | D1 data-access layer, auth (login, sessions, CSRF, roles, rate limits), admin shell, audit and revisions | Auth and permission integration tests |
| **3** | CMS CRUD with the workflow state machine for software, categories, alternatives, comparisons and pages (blocks); preview; history and rollback; soft delete and restore; redirects | Workflow and concurrency tests |
| **4** | **Bulk CSV import**: dry-run, dedup, error CSV, batched commit; seed import of 100 drafts; status dashboard | All `CMS_BULK_IMPORT_AND_PUBLISHING.md` acceptance tests |
| **5** | Public templates for all page types, search/filters, sitemap, robots, canonical, breadcrumbs, JSON-LD | a11y and SEO review; drafts not reachable |
| **6** | Monetization: `/go/` redirects, affiliate links, promotions, ad slots, consent, ads.txt, metrics | Labeling, expiry and role tests |
| **7** | Media (R2), inquiries form (spam-protected), MFA (TOTP), editorial content review of the first 50 profiles | Staging UAT |
| **8** | Staging deploy → owner sign-off → production deploy → live domain smoke test | Live smoke test |

Phases 2–4 are the critical path, because the import/review/publish flow blocks the release.

## Open questions for the owner (sensible defaults chosen; change any of them)

1. **Cloudflare access.** Staging and production need a Cloudflare account connected to this environment (API token
   with Workers, D1 and R2 edit scopes) and confirmation that `findbetteralternatives.com` is on that account. *Default:* build and test locally until then.
2. **Cloudflare Access on `/admin`.** *Default:* recommended, not required. The application auth stands on its own.
3. **Editorial content for the 50 published profiles.** The CMS will hold the research workflow, but original descriptions,
   verified pricing and alternative rationale must be written and fact-checked. Decide whether Claude drafts them for human
   review (stored as drafts with sources; never auto-published) or your editors write them. *Default:* Claude prepares drafts with sources, and a human approves.
4. **Consent / CMP.** *Default:* first-party banner now; Google-certified CMP before AdSense goes live in EEA/UK.
5. **Brand.** *Default:* neutral design (teal accent, system font stack) that can be edited in site settings.
