# Final Handoff to Claude Code

## User-approved decisions
- Domain: **FindBetterAlternatives.com** (user reports ownership)
- Development: **Claude Code + private GitHub repository**; Cloudflare for hosting and application backend
- Stack: **Astro, TypeScript, Tailwind, React Islands, Workers, D1 and R2**
- Product launch target: **100 candidates seeded; 50 published after review; 50 remain drafts**
- Every public content page editable in `/admin` with Create New Page support
- Version 1 **must** include working CSV import, duplicate detection, dry-run preview, draft approval, one-click publication, history and batch import reporting
- Search, category, alternatives, side-by-side comparison, filters, guides, SEO fields and canonical routes
- Monetization: AdSense, affiliate buttons on selected products, clearly labeled paid promotions, schedules and click tracking
- Manual advertiser payments initially; automated vendor billing and self-service later
- Expand via admin or Claude-prepared CSV batches without GitHub source changes

## Critical architectural rule
The backend must be dynamic even though most public content can be cached or prerendered. For immediate CMS publishing, render D1-backed routes on Cloudflare Workers; don't claim static build pages instantly update without revalidation/rebuild.

## Live deployment prerequisites
- Actual GitHub repository and Cloudflare account access, domain DNS ownership/configuration, D1/R2 bindings, secrets, staging deployment, tests, admin authentication and editorial sign-off.
- Never store API keys in repo. Never claim production deployment or AdSense approval until verified.

## Order of execution
1. Read root `CLAUDE.md` and all `docs/` files.
2. Document Phase 0 architecture and migrations for review.
3. Implement security/auth, database, CMS and public shells with tests.
4. Implement and test CSV import/review/publish end-to-end (V1 release blocker).
5. Import 100 candidates as drafts; approve and publish 50 only after data review.
6. Add affiliate, ad slots, sponsored campaigns and SEO; staging QA.
7. Confirm Cloudflare live deployment with a real successful URL test.

See `docs/CMS_BULK_IMPORT_AND_PUBLISHING.md` for acceptance criteria.
