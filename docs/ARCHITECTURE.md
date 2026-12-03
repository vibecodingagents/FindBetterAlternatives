# Architecture and Deployment

## System
- **Public:** Astro pages delivered via Cloudflare Workers and static assets/CDN.
- **Server:** Cloudflare Worker endpoints for public read/search and secured admin CRUD.
- **Data:** Cloudflare D1 for editorial records, relationships, authors, affiliate links, sponsorship campaigns and audit records.
- **Media:** Cloudflare R2 storing validated files; public images served through controlled URLs.
- **UI:** Astro layouts, typed reusable components; React only where advanced forms/search need it.
- **Source:** Private GitHub repo, branches and PRs with CI checks.

## Publishing approach — choose in Phase 0
**Recommended MVP:** Hybrid Astro: prerender evergreen marketing/legal pages; render database-backed software, categories and comparisons on the server with caching/revalidation strategies. Admin publishes to D1 and the page updates without full GitHub commits. This is simpler for frequently changed content and campaign schedules.

**Alternative:** Static rebuild-on-publish: admin persists content then triggers a trusted build/deploy workflow. More static HTML, but edits are delayed and scheduling/promotions need special handling. Never expose a GitHub token or deployment secret in frontend code.

Use one publishing strategy consistently; do not promise that fully prerendered pages update instantly from D1.

## Suggested repository
```text
findbetteralternatives/
├── CLAUDE.md
├── docs/
├── public/
│   ├── ads.txt
│   └── assets/
├── src/
│   ├── components/{common,software,compare,ads,admin}/
│   ├── layouts/
│   ├── pages/{software,alternatives,compare,categories,guides,admin}/
│   ├── lib/{db,auth,seo,validation,tracking}/
│   ├── content/
│   ├── styles/
│   └── middleware.ts
├── migrations/
├── tests/{unit,integration,e2e}/
├── .github/workflows/
├── astro.config.mjs
├── wrangler.jsonc
└── package.json
```

## Deployment and environments
- Development, preview/staging, production with isolated D1/R2 resources.
- Deploy on merges to `main` only after CI checks, with manual release gate initially.
- Apply D1 migrations via reviewed migration files; backup production before risky migrations.
- Secrets through Cloudflare environment configuration, never committed.
- Use Cloudflare domain DNS, HTTPS, cache controls and observability.
- Implement robots.txt, sitemap.xml, canonical URLs and public URL configuration.

## Search approach
MVP: normalized D1 search with appropriate indexes and simple filters. Later assess FTS or an external search index only if actual catalog size/performance requires it.

## Content provenance
Store `source_urls`, `last_verified_at`, editorial notes, user-facing disclosure where applicable. Never scrape competitor catalogs wholesale to auto-publish unreviewed content.
