# Mandatory Version 1: Scalable CMS, Bulk Import and One-Click Publishing

**This is a blocking launch requirement, not a future enhancement.** Design for 10,000+ software records without creating one Astro source file per product. Capacity is an architecture target; load-test before claiming a verified limit.

## The complete editorial flow
1. Admin signs in using secure sessions and roles. Every write action enforces authorization on the server.
2. Admin selects **Bulk Import** and uploads a CSV of 1–500 records (larger files may be chunked).
3. System validates headers, required values, UTF-8 encoding, slug uniqueness, URL safety, allowed categories, and record lengths.
4. Generate a **dry-run preview**: new, duplicates, conflicts, invalid rows; show line-specific errors and allow a CSV error export.
5. Deduplicate by normalized canonical website/domain, verified identifiers, and normalized name; do not auto-merge ambiguous collisions.
6. Admin approves import. Process in resumable, idempotent batches and preserve previous editorial content, affiliate and sponsorship fields.
7. New records are `draft`, not indexed, not publicly accessible. Never mass-publish on import.
8. Authorized editor reviews factual claims, official links, license, screenshots rights, original descriptions, comparison rationale and source dates.
9. Reviewer approves: `draft` -> `in_review` -> `approved`. Only authorized Publisher/Admin can publish.
10. **One-click Publish** on an approved record changes status, logs who/when, and makes SSR public route available; invalidate the relevant caches and update sitemap/search data. Publishing must be atomic/idempotent.
11. Unpublish/archive must hide the page publicly and remove it from sitemap and public search; preserve slug redirects and revision history.
12. Bulk review/publish can be added with explicit confirmation and per-item eligibility checks, not a blanket publish-all action.

## Functional acceptance tests (must pass)
- Upload a mixed CSV with 100 new rows, 8 repeats, 3 invalid URLs: accurate counts; no duplicate production entries.
- Upload the same valid CSV twice: second import creates **zero** extra records.
- Editing an existing record in the CSV never silently overwrites curated text, ranking, or money-related fields.
- Invalid data produces a downloadable error report with original line number.
- A draft/preview page cannot be indexed or accessed by anonymous visitors; unauthorized preview URLs fail.
- Admin publishes one approved profile: visible by canonical URL and category, searchable, sitemap updated without git edits.
- Admin adds a new category/guide/comparison page through the CMS and publishes it without a code deploy.
- Concurrent edits cannot silently overwrite each other; use revisions/optimistic concurrency.
- Role checks prevent ordinary editors or unauthenticated users from publishing or modifying ad/affiliate configurations.
- A future batch of 500 imports with bounded worker execution and reliable retry behavior.

## Operational requirements
- CSV schema is documented, downloadable as a template and versioned.
- Keep import job status and audit logs; prefer a D1 `import_jobs` + `import_rows` design and process batches safely within Workers execution limits.
- Allow manual product addition, CSV import, and research-assisted seed preparation. Claude Code research happens in developer workflow; do NOT automatically write unverified AI output straight to published records.
- Add global CMS editors for homepage sections, menu/footer, legal pages, FAQs, SEO, categories, media, comparison pages, affiliate buttons and sponsored slots.
- Dynamic SSR routes on Cloudflare Workers + D1 are preferred for immediately published CMS content. Cache with controlled invalidation. Stable marketing shell can remain pre-rendered.
- Public software pages must never include draft fields, private notes, unverified price claims or unpublished promotions.
- Do not invent search volume, pricing, star reviews, endorsements, affiliate links or sponsored claims.
