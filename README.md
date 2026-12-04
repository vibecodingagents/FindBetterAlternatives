# FindBetterAlternatives.com

Software alternatives and comparison directory with an editorial CMS. Stack: Astro 7 (server output) on Cloudflare
Workers, D1, R2, Tailwind CSS 4, strict TypeScript. See `docs/PHASE_0_ARCHITECTURE.md` for the architecture decisions
and phase plan. `CLAUDE.md` and `docs/` hold the project requirements.

**Status:** Phases 1–7 built (CMS, bulk import, monetization, analytics, MFA, inquiries). Staging deploys from GitHub
Actions (see Environments); production is not deployed.

## Local development

Requires Node 22+.

```bash
npm ci
cp .dev.vars.example .dev.vars      # fill in local-only secrets
npm run db:migrate:local            # apply migrations to the local D1 (SQLite under .wrangler/)
npm run dev                         # Astro dev server with Cloudflare bindings
```

Create your first administrator and load the launch seed as drafts:

```bash
npm run admin:create -- --email you@example.com --name "Your Name"   # prints a generated password once
npm run seed:import -- --email you@example.com                       # 100 drafts, 0 published; safe to re-run
```

Then sign in at `/admin/`. Imported products are drafts flagged "needs verification": each one needs an original
summary, verified facts and a completed review checklist before it can be submitted, approved and published.

Run the built Worker exactly as Cloudflare would:

```bash
npm run build && npx wrangler dev --port 8787
npm run smoke -- http://localhost:8787
```

## Quality gates

| Command                  | What it runs                                                                |
| ------------------------ | --------------------------------------------------------------------------- |
| `npm run lint`           | ESLint (typescript-eslint strict, astro) + Prettier check                   |
| `npm run typecheck`      | `astro check` + `tsc --noEmit` (strictest)                                  |
| `npm test`               | Vitest unit + integration tests (real D1 via Miniflare, all migrations)     |
| `npm run test:e2e`       | HTTP end-to-end tests against `wrangler dev` on port 8787                   |
| `npm run build`          | Production Worker build                                                     |
| `npm run smoke -- <url>` | HTTP smoke test against a running instance                                  |
| `npm run a11y -- <url>`  | axe-core WCAG A/AA scan (signed-in admin too with `A11Y_EMAIL`/`_PASSWORD`) |

CI (`.github/workflows/ci.yml`) runs all of these on every pull request.

## Content management

Everything public is stored in D1 and edited in `/admin/`; no page needs a code change or deploy:

- **Software, categories, comparisons**: draft → in review → approved → published, with preview, revision history,
  rollback, soft delete/restore and automatic 301s when a published slug changes.
- **Moving products between categories**: on the Software list, select products and choose "Move to category"
  (changes the primary category) or "Also add to category". Each product is saved through the normal edit path
  (revision and audit entry). A live product can only move into a published category, and a category can't be
  deleted while products still use it. After deleting a published category, add a 301 for its old URL under
  Redirects; renaming a published category's slug adds that redirect automatically.
  `scripts/apply-category-merge.ts` applies a whole reorganisation from a plan file
  (`data/category-merge-2026-12.json`, the merge approved on 2026-12-04) through these admin screens:
  `FBA_EMAIL=… FBA_PASSWORD_FILE=… npx tsx scripts/apply-category-merge.ts --base <url> [--dry-run]`
- **Pages** (Add New Page): general pages at `/{slug}/`, guides at `/guides/{slug}/`, collections, sponsored pages
  (always labeled) and the homepage sections, built from validated content blocks.
- **Bulk import** (`/admin/import/`): CSV upload → dry-run preview (new / duplicate / conflict / invalid) →
  approval → batched commit of drafts. See [`docs/IMPORT_CSV.md`](docs/IMPORT_CSV.md).
- **Launch profile drafts** (`data/launch-profiles/*.json`): AI-drafted summaries, use cases, features, platforms,
  SEO text and 3–5 alternatives for the 50 launch products, written without prices and flagged "needs verification".
  `scripts/apply-launch-profiles.ts` applies them through the admin forms (validation, revisions, audit log) to
  imported records that are still untouched drafts, saves the alternatives as drafts and submits each profile to
  In review. A human editor verifies facts, ticks the checklist, approves and publishes.
  `FBA_EMAIL=… FBA_PASSWORD_FILE=… npx tsx scripts/apply-launch-profiles.ts --base <url> [--dry-run]`
- **Site pages** (`data/pages/*.json`): CMS page content: About (`/about/`), Contact (`/contact/`), Submit a tool (`/submit-a-tool/`), Corrections (`/corrections/`), Advertise (`/advertise/`), the editorial policy (`/editorial-policy/`), the affiliate disclosure (`/affiliate-disclosure/`), the advertising disclosure (`/advertising-disclosure/`), the privacy policy (`/privacy/`) and terms of use (`/terms/`).
  `scripts/apply-pages.ts` creates each page through the admin's "Create page" form and, with `--publish`, submits,
  approves and publishes it; a page whose URL already exists is never changed. Add the footer link under
  Settings → Footer (e.g. `Legal | Privacy policy | /privacy/` and `Legal | Terms of use | /terms/`).
  `FBA_EMAIL=… FBA_PASSWORD_FILE=… npx tsx scripts/apply-pages.ts --base <url> [--dry-run] [--publish]`
- **Media library** (`/admin/media/`): image uploads to R2 (type sniffed from bytes, SVG refused) with alt text and a
  rights note; used for logos, image blocks and promotion creatives.
- **Social share images** (`public/og/*.jpg`): 1200×630 cards shown when a page is shared (Open Graph and X).
  Product profiles and alternatives pages use the "alternatives" card, comparisons "compare", category pages
  "categories", everything else "default". They show only the site's own branding. Any page (including the
  homepage), software profile, category or comparison can use its own image instead: pick it under "Share image"
  in its admin form (a product's image is used on its profile and its alternatives page). Only JPEG or PNG images of
  at least 600×315px in a wide ratio are listed and accepted, and an image in use can't be deleted. Change the copy in
  `scripts/share-images/render.cjs`, run `node scripts/share-images/render.cjs` (needs Playwright) and commit the
  images; bump the version in both that script and `src/lib/share-image.ts` so platforms refresh cached copies.
- **Inquiries** (`/admin/inquiries/`): messages from the contact, tool submission, correction and advertising forms.
  Add the form to any CMS page with the "Contact / submission form" block; it posts to `/inquiry/` and works without
  JavaScript. Spam defences: honeypot field, signed render time (too-fast or stale posts are refused), 5 posts per
  hour per IP, and link-heavy messages filed under Spam (auto-deleted after 30 days). Read-only viewers cannot see
  inquiries because they contain contact details.
- **Site settings**: navigation, footer and disclosure texts.

### Pages to create before launch

These are ordinary CMS pages (Pages → Add New Page), so no code change is needed: About, Contact (form block,
type "contact"), Submit a tool ("submission"), Advertise ("advertising"), Corrections ("correction"), Privacy
policy at `/privacy/` (linked from the consent banner and the forms), Terms, Affiliate disclosure, Advertising
disclosure and Editorial policy. Their text must be written or approved by the owner.

## Monetization

Managed in `/admin/monetization/` by the `admin` and `monetization` roles (editors cannot change it; the monetization
role cannot edit editorial content). See [`docs/MONETIZATION_ADMIN.md`](docs/MONETIZATION_ADMIN.md).

- **Outbound links** always go through `/go/{slug}/` or `/go/promo/{id}/`; the destination is looked up server-side.
- **Affiliate links** start inactive and can only be activated after a partnership verification date is recorded.
- **Paid promotions** are shown only while active, paid (or waived) and inside their UTC schedule; every unit is
  labeled "Sponsored" or "Advertisement" and never changes editorial order.
- **AdSense** stays off until a real publisher ID, an enabled slot and the visitor's consent are all present.

## Analytics (Google Analytics 4 and Tag Manager)

Production ships with the site's IDs as defaults in `wrangler.jsonc` (`GA4_ID` = `G-ZKK56GJH8X`, `GTM_ID` =
`GTM-PNXJJX3L`, `env.production.vars`). Local and staging have none, so test traffic never reaches the real property.

Administrators can override them in **Site settings → Analytics** (`/admin/settings/analytics/`). Once that form is
saved, the saved values (including "off") win over the deployment defaults. The page shows which source is in use.

- Loads on every public page, only for visitors who accepted **Analytics** in the consent banner; never on admin,
  sign-in or preview pages. Advertising and analytics are separate choices.
- Visitors can change or withdraw consent at any time via **Cookie settings** (`/consent/`, linked in the footer);
  withdrawing expires the `_ga` cookies.
- Consent Mode v2: analytics storage granted after consent; ad storage, ad user data and ad personalization denied.
- The Content-Security-Policy allows Google's analytics and Tag Manager domains only for consenting visitors. Tags
  added in Tag Manager that load other vendors' scripts, or Custom HTML tags, are blocked until the policy in
  `src/lib/security-headers.ts` is extended. This keeps GTM from becoming an unreviewed way to add scripts.
- If the Tag Manager container also fires a GA4 tag, leave the GA4 field empty to avoid counting page views twice.

## Secrets and sign-in security

| Secret           | Purpose                                                                  | How to create             |
| ---------------- | ------------------------------------------------------------------------ | ------------------------- |
| `SESSION_SECRET` | Salts IP hashes for rate limits and audit; signs inquiry form timestamps | `openssl rand -base64 32` |
| `TOTP_ENC_KEY`   | AES-GCM key that encrypts two-factor secrets at rest (32 bytes, base64)  | `openssl rand -base64 32` |

Set them per environment with `npx wrangler secret put <NAME> --env staging` (and `--env production`), and locally
in `.dev.vars`. Changing `TOTP_ENC_KEY` makes existing two-factor enrollments unreadable: affected users must be
reset by an administrator and enroll again.

**Two-factor sign-in** (TOTP, any authenticator app) is enabled per user on **My account**. Ten one-time recovery
codes are shown once at enrollment. Each code from the app is accepted only once. While a session has not passed the
second factor it has no permissions at all. Administrators can reset a user's two-factor sign-in from **Users** after
confirming the person's identity outside the system. Enabling it for every administrator account is strongly
recommended before launch.

## Environments

`wrangler.jsonc` defines local, `staging` and `production`. Each has its own D1 database and R2 bucket. To build for
an environment, set `CLOUDFLARE_ENV=staging` (or `production`) at build time. Production deploys and production
migrations require explicit owner approval; production resource IDs are still placeholders.

**Staging** (`findbetteralternatives-staging`, https://findbetteralternatives-staging.raghavendramarena.workers.dev,
`noindex`): D1 `fba-staging` (migrated) and R2 `fba-media-staging` exist, and the Worker secrets are set. It is
deployed by `.github/workflows/deploy-staging.yml` on every push to `main` or the development branch, after lint,
types, tests and build pass; the workflow then applies pending migrations, deploys and runs the smoke test. It needs
the repository secrets `CLOUDFLARE_API_TOKEN` (Workers Scripts, D1 and R2 edit) and `CLOUDFLARE_ACCOUNT_ID`; without
them the deploy is skipped. Create the first staging administrator with
`npx tsx scripts/create-admin.ts --env staging --email … --name …` and run the printed `wrangler d1 execute` command.
