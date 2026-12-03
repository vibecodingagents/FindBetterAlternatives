# Development Roadmap — Phase 0 to Launch

**Estimates:** A single experienced developer with Claude Code may create a prototype quickly; fully tested, production-hardened features require more time. One day is a **prototype/MVP sprint**, not a guarantee of a complete commercial website.

| Phase | Scope | Deliverable | Exit gate |
|---|---|---|---|
| 0 | Review project docs, schema, hosting architecture, publish strategy | ADRs, backlog, schema outline, approved design direction | Architecture approval |
| 1 | Repo, Astro, Tailwind, Cloudflare, CI | Preview deployment and app shell | Typecheck/build green |
| 2 | Public pages and responsive design system | Home, categories, software, alternatives, compare shells | Responsive/a11y review |
| 3 | D1 migrations, secure admin auth, content CRUD | Admin can edit all major page types | Permission/integration tests |
| 4 | Search/filter, media, previews, editorial validation | Working content workflow | QA on example content |
| 5 | AdSense, affiliate destinations, sponsored campaigns | Configurable monetization UI | Labeling/expiration tests |
| 6 | SEO, legal, performance, analytics | Sitemaps, canonical, disclosures | SEO and privacy review |
| 7 | Content population and launch checks | Fact-checked initial catalog, staging UAT | Go/no-go checklist |
| 8 | Production launch and monitoring | Domain live, rollback plan, issue tracker | Smoke test passes |

## Fast one-day prototype target
- App foundation, page templates, perhaps 5–10 checked software listings, basic admin CRUD, affiliate link field, a manually administered sponsorship field, demo/disabled AdSense integration.
- Do not imply all security, publishing, data quality and legal requirements are satisfied.

## Release 1 target
- 10–25 fact-checked profiles and a meaningful small comparison catalog.
- Secure editorial admin; affiliate and sponsor system; correct content disclosures and deployment.
- Full acceptance checks in `TESTING_SECURITY.md`.

## Release 2+
- Expand to 100+ high-quality alternatives pages.
- Better filters, search, migration guides, editorial review process, campaign analytics.
- Vendor submission/advertiser self-service and payment processing only after validated demand.

## Claude Code workflow for each phase
1. Read docs and audit current branch.
2. Write a concise implementation plan with risks.
3. Implement small vertical slices.
4. Run tests and report results.
5. Create PR for review; merge only after approval.


## Revised gate: 50 seed products + future pages
1. Implement CMS templates and Add New Page.
2. Seed 50 products as drafts.
3. Verify and publish a small editorially reviewed subset first.
4. Test promotions/affiliate tagging and AdSense placements.
5. Deploy preview with GitHub -> Cloudflare; deploy production only after administrator and security sign-off.
6. Expand through admin, with editorial status, revisions and SEO validation.


## Final V1 override
Before any production launch, implement `CMS_BULK_IMPORT_AND_PUBLISHING.md` and pass its tests. Seed all 100 candidates as drafts; target 50 editorially approved live products and 50 remaining drafts. Older example MVP counts above are illustrative only and do **not** replace this agreed launch target.
