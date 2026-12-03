# FindBetterAlternatives.com

Software alternatives and comparison directory with an editorial CMS. Stack: Astro 7 (server output) on Cloudflare
Workers, D1, R2, Tailwind CSS 4, strict TypeScript. See `docs/PHASE_0_ARCHITECTURE.md` for the architecture decisions
and phase plan. `CLAUDE.md` and `docs/` hold the project requirements.

**Status:** Phase 1 foundation (app shell, config, CI). Not deployed.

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
- **Pages** (Add New Page): general pages at `/{slug}/`, guides at `/guides/{slug}/`, collections, sponsored pages
  (always labeled) and the homepage sections, built from validated content blocks.
- **Bulk import** (`/admin/import/`): CSV upload → dry-run preview (new / duplicate / conflict / invalid) →
  approval → batched commit of drafts. See [`docs/IMPORT_CSV.md`](docs/IMPORT_CSV.md).
- **Media library** (`/admin/media/`): image uploads to R2 (type sniffed from bytes, SVG refused) with alt text and a
  rights note; used for logos, image blocks and promotion creatives.
- **Site settings**: navigation, footer and disclosure texts.

## Monetization

Managed in `/admin/monetization/` by the `admin` and `monetization` roles (editors cannot change it; the monetization
role cannot edit editorial content). See [`docs/MONETIZATION_ADMIN.md`](docs/MONETIZATION_ADMIN.md).

- **Outbound links** always go through `/go/{slug}/` or `/go/promo/{id}/`; the destination is looked up server-side.
- **Affiliate links** start inactive and can only be activated after a partnership verification date is recorded.
- **Paid promotions** are shown only while active, paid (or waived) and inside their UTC schedule; every unit is
  labeled "Sponsored" or "Advertisement" and never changes editorial order.
- **AdSense** stays off until a real publisher ID, an enabled slot and the visitor's consent are all present.

## Environments

`wrangler.jsonc` defines local, `staging` and `production`. Each has its own D1 database and R2 bucket. Resource IDs
are placeholders until a Cloudflare account is connected. To build for an environment, set `CLOUDFLARE_ENV=staging`
(or `production`) at build time. Production deploys and production migrations require explicit owner approval.
