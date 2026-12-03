# Testing, Security, Privacy and Launch Checklist

## Automated quality gates
- [ ] TypeScript strict type checks
- [ ] ESLint and formatting
- [ ] Unit tests for content validation, comparisons, affiliate URLs, campaign scheduling
- [ ] Integration tests against isolated D1 test database
- [ ] End-to-end tests for public search and admin create/edit/publish/unpublish
- [ ] Astro production build and Cloudflare preview deployment
- [ ] Accessibility and mobile smoke tests

## Admin security
- [ ] All `/admin` and mutation endpoints require server-side authentication and authorization
- [ ] MFA available for privileged users and secure session/cookie handling
- [ ] CSRF mitigations where applicable
- [ ] Output escaping/sanitization for rich text, Markdown, titles and descriptions
- [ ] Safe URL allowlist/protocol validation; no open redirects via outbound link endpoint
- [ ] Rate limiting on auth, forms and click tracking
- [ ] R2 upload file-type and size validation; protected upload operations
- [ ] Environment secrets not present in GitHub source, build output or public client bundles
- [ ] Content change audit trail and backups/migration rollback plan

## Content checks
- [ ] No fabricated rating or review data
- [ ] Pricing facts verified and sourced
- [ ] Editorial rank independent of commercial sponsorship
- [ ] Disclosures displayed for affiliate/sponsored items
- [ ] Paid promotions expire automatically and use UTC timestamps

## SEO and compliance
- [ ] Canonicals and clean slugs
- [ ] robots.txt and sitemap generated properly
- [ ] Admin and draft pages blocked from indexing and access
- [ ] Privacy, terms, affiliate disclosure, advertising disclosure, contact pages
- [ ] Consent implementation reviewed for supported jurisdictions and ad configurations
- [ ] AdSense IDs correct if approved; correct ads.txt if applicable
- [ ] No invalid ad click incentives or deceptive placement

## Production acceptance
- [ ] HTTPS domain resolves
- [ ] Cloudflare deployments healthy; logs and error monitoring enabled
- [ ] Public site works on phone and desktop
- [ ] First admin logs in and edits all public page types
- [ ] Publishing renders updated content according to chosen architecture
- [ ] Affiliate link uses correct approved URL and sponsored relation
- [ ] Sponsored card labeled; scheduled expiry validated
- [ ] No broken links; representative images have alt text
- [ ] Backup, rollback and recovery owner identified
