# Claude Code Prompts by Phase

## Phase 0 — planning
> Read CLAUDE.md and docs/README.md, PROJECT_SPEC.md, ARCHITECTURE.md, CONTENT_MODEL.md. Inspect the repository. Propose an ADR for content publishing strategy, database, secure admin authentication and promotion scheduling. Produce a phased task list. Do not implement or deploy yet.

## Phase 1 — foundation
> Implement Phase 1 only from docs/ROADMAP.md. Set up Astro, strict TypeScript, Tailwind, Cloudflare Workers and GitHub CI. Add staging configuration. Run lint/typecheck/build and report actual results. Commit on a feature branch.

## Phase 2 — UI
> Build responsive public layouts and accessible software, alternatives, comparison and category page templates with realistic placeholder-free empty states. Keep brand settings editable. Test mobile and keyboard navigation.

## Phase 3 — CMS
> Build D1 schema migrations and a secure admin dashboard. Implement CRUD, drafts, previews, publish/unpublish and audit logs for all public content types. Enforce permissions on the server. Test unauthorized access.

## Phase 4 — editorial workflow
> Implement software feature attributes, comparison relationships, filtering, media uploads, source/verification dates and a real preview workflow. No fabricated reviews, ratings or pricing.

## Phase 5 — monetization
> Implement configurable AdSense slots (without fake IDs), optional approved affiliate URL per software button, and admin-managed paid promotions with clear labels, scheduled expiration, and privacy-safe tracking. Add compliance tests.

## Phase 6 — SEO and release
> Audit canonical URLs, metadata, sitemap, structured data, legal disclosures, accessibility, performance, secrets and security. Test staging end to end, document gaps and prepare a release PR. Do not deploy production without approval.

## Bug-fixing prompt
> Reproduce the bug first, identify root cause, write regression coverage, fix only the affected feature, then rerun relevant tests and report exact results.

## Content expansion prompt
> Add a small, fact-checked set of software profiles in one topical category. Document supporting source URLs and verification dates. Do not scrape or invent facts and do not publish thin duplicate alternatives pages.
