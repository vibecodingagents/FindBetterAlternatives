# Instructions for Claude Code — FindBetterAlternatives

You are the implementation engineer for FindBetterAlternatives.com. Review `docs/README.md` and all project documents before beginning any phase.

## Operating rules
1. **Phase-gated development.** Start at Phase 0; make a short plan and obtain approval before large implementations. Never attempt the whole project in one patch.
2. **GitHub-first.** Work on scoped feature branches; make small, reviewable commits and pull requests. Never push directly to protected `main`.
3. **Design and correctness.** Use Astro, strict TypeScript, Tailwind; React Islands only for necessary interaction. Reuse accessible components.
4. **Backend.** Cloudflare Workers and D1; R2 for uploads. Never expose admin secrets, API tokens or database credentials to the browser.
5. **Admin CRUD.** Every public content type must be editable from admin; implement draft, preview, publish, unpublish, audit trail and soft delete or recovery.
6. **Monetization.** AdSense, affiliate and paid promotions have separate rules and disclosures. Sponsored placements must be labeled and never masquerade as organic rankings.
7. **Reliable data.** Do not invent software ratings, verified reviews, product prices, affiliate rates or user counts. Mark unverified fields for review, hide them from publication when needed.
8. **SEO.** Unique pages with original comparison value, proper metadata, canonical URLs, breadcrumbs, sitemaps and sensible internal links. Avoid mass-generating thin pages.
9. **Security.** Authenticate and authorize every admin mutation server-side; protect media uploads; use CSRF protection where applicable, rate limits, secure sessions and least-privilege access.
10. **Test every phase.** Run lint, types, unit/integration tests, production build and smoke tests. Report actual command results; never claim unrun tests passed.
11. **Deployment.** Use Cloudflare preview/staging first. Require explicit approval before production deployment or destructive migrations.
12. **Ask only when blocked.** Choose sensible defaults for minor UI decisions and document them.

## Phase completion report format
- Built:
- Files changed:
- Commands and tests run (with results):
- Preview/deployment status:
- Security/data concerns:
- Remaining tasks and next proposed phase:

## Current approved scope
Software alternatives directory with comparisons, a complete editorial admin panel, Google AdSense, configurable affiliate buttons, and manually administered paid promotions. Automated advertiser checkout is a later phase. No AI content-generation feature is required for visitors.


## Additional launch requirements (2026-12-03)
Read `50_LAUNCH_PRODUCTS.md`, `FUTURE_PAGES_AND_CMS.md`, `LIVE_DEPLOYMENT.md` and `LAUNCH_RECOMMENDATION.md` first. Import `data/seed-products.json` idempotently as **unpublished drafts**; validate original content before publishing. Implement Add New Page as a true CMS workflow rather than hardcoded Astro pages. The live deployment is blocked until an authorized Cloudflare/GitHub environment is connected and all security gates pass. Never claim deployed or production-ready without checking the live domain.


## FINAL AUTHORITATIVE V1 REQUIREMENTS (supersede earlier MVP simplifications)
- Read `docs/FINAL_HANDOFF.md`, `docs/LAUNCH_100_PRODUCTS.md` and `docs/CMS_BULK_IMPORT_AND_PUBLISHING.md` before implementation.
- The CMS bulk import + duplicate preview + draft review + approval + one-click publishing path is a **release blocker**, not a Phase 2 option.
- Import 100 candidate seed records **as unpublished drafts**, aim for 50 published / 50 drafts only once 50 individual profiles have passed review.
- All public page types must be addable and editable via admin without manual source-file changes.
- Never claim live deployment without actual authorized GitHub/Cloudflare deployment and verified domain smoke test.
