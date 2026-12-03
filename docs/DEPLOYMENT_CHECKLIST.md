# GitHub -> Cloudflare Live Deployment Checklist

- [ ] Create private GitHub repository and protect `main` with PR + CI checks
- [ ] Set up Astro with Cloudflare adapter for server-rendered CMS routes
- [ ] Cloudflare Workers configuration, preview environment and GitHub build integration
- [ ] Create D1 database and apply versioned migrations separately to staging and production
- [ ] Create R2 bucket and approved media upload workflow
- [ ] Configure admin authentication, secret storage, origin policies and rate limits
- [ ] Set staging environment, preview URLs and access restrictions
- [ ] Confirm data backup, rollback, migration rollback plan and audit history
- [ ] Run lint, strict typecheck, unit tests, integration tests, accessibility checks and production build
- [ ] Run CSV import and duplicate/idempotence/roles/publish acceptance tests
- [ ] Verify sponsorship labels, `rel=sponsored` affiliate links, consent implementation and legal pages
- [ ] Confirm robots, canonical URLs, sitemap, metadata and protection of private/draft URLs
- [ ] Connect `findbetteralternatives.com` DNS only after staging passes
- [ ] Publish approved content and smoke-test live pages, admin login and publishing
- [ ] Confirm AdSense publisher ID configuration; **approval not implied**
- [ ] Monitor production errors and configure alerting, logs and backup policy

Do not claim site is deployed until URL loads, intended pages render, login is secure and CMS publishes correctly. Production actions require owner authorization.
