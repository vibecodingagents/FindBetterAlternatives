# FindBetterAlternatives.com — Claude Code Project Pack

**Version:** 1.0  
**Prepared:** 2026-12-03  
**Project:** Software, SaaS, apps and AI-tool alternatives and comparison directory.  
**Domain:** https://findbetteralternatives.com

## Vision
Help visitors compare software and switch to better alternatives, with transparent pricing, platforms, features, and migration guidance. Make the site editable from a secure admin dashboard. Monetize with Google AdSense, affiliate buttons on selected products, and clearly identified paid promotions.

## Chosen stack
- **Development:** Claude Code working in a **private GitHub** repository, using feature branches and pull requests.
- **Frontend:** Astro, TypeScript (strict), Tailwind CSS, selective React Islands.
- **Hosting/backend:** Cloudflare Workers; Cloudflare D1 for relational content; Cloudflare R2 for uploads.
- **Admin:** authenticated `/admin` interface with server-side authorization, content editing and publishing.
- **Search:** start with a server-side searchable D1 catalog and/or a small client-side index, replace if scale demands.
- **Revenue:** Google AdSense, affiliate outbound buttons, manually approved paid sponsored placements.

## Start here in Claude Code
1. Create/open the private `findbetteralternatives` GitHub repository.
2. Copy these `.md` files to a `docs/` directory in the repo. Place `CLAUDE.md` at the **repository root**.
3. Open Claude Code in that repository.
4. Ask: **“Read CLAUDE.md and docs/PROJECT_SPEC.md. Perform Phase 0 only, document the plan, and do not deploy.”**
5. Approve plans before edits, especially migrations, security, payment or production deployments.

## Document index
- `CLAUDE.md` — working instructions for Claude Code.
- `PROJECT_SPEC.md` — requirements, scope and acceptance criteria.
- `ARCHITECTURE.md` — application structure, publishing and deployment.
- `CONTENT_MODEL.md` — entities and data relationships.
- `ADMIN_PANEL.md` — screens, permissions and editorial workflow.
- `MONETIZATION.md` — AdSense, affiliate and paid sponsorship rules.
- `SEO_CONTENT.md` — SEO, comparison page templates and editorial quality.
- `ROADMAP.md` — phases 0 through launch, with realistic scopes.
- `TESTING_SECURITY.md` — QA, security and launch gates.
- `CLAUDE_PROMPTS.md` — ready-to-use phased Claude Code prompts.

## Critical distinctions
- The public site can be mostly static, **but an editable admin dashboard and time-limited promotions require a dynamic backend**. Choose an explicit publishing architecture (see `ARCHITECTURE.md`).
- Google AdSense integration is not equivalent to AdSense approval or live ad delivery.
- Do not fabricate reviews, rankings, pricing, ratings, testimonials, traffic figures or affiliate terms.
- Do not copy competitor content or logos without an appropriate right or lawful basis.
- Do not ship placeholder tools, false claims or unfinished admin routes.


## Version 2 additions
- `50_LAUNCH_PRODUCTS.md` — 50 researched product candidates, grouped by category (not search ranking).
- `data/seed-products.json` and `.csv` — importable unpublished draft seed data.
- `FUTURE_PAGES_AND_CMS.md` — add arbitrary pages later from admin without coding.
- `LIVE_DEPLOYMENT.md` — GitHub and Cloudflare production runbook and prerequisites.
- `LAUNCH_RECOMMENDATION.md` — preferred staged launch and future options.

Do not mistake the specification pack for a built/deployed application.


## Final package update
This final package adds `FINAL_HANDOFF.md`, `LAUNCH_100_PRODUCTS.md`, `CMS_BULK_IMPORT_AND_PUBLISHING.md` and `DEPLOYMENT_CHECKLIST.md`. It also expands the **draft-only** seed catalog to **100 products** (some official URLs intentionally left empty for verification). These requirements override any older description of bulk import as optional or a later feature. Follow the root `CLAUDE.md` first.
