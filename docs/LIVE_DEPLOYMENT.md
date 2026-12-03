# GitHub -> Cloudflare Live Deployment Runbook

**State:** preparation instructions only. This documentation pack is NOT a deployed website, does not include the full Astro app, and does not authorize us to change the user's Cloudflare/DNS settings.

## Requirements
- A GitHub repo with the actual Astro application (not just these documentation files)
- A Cloudflare account with access to the domain and Workers, D1 and optionally R2
- Authenticated CLI or authorized Cloudflare/GitHub integration
- A reviewed implementation with passing production build and tests

## Sequence
1. Scaffold an Astro site compatible with current Cloudflare Workers; inspect official Astro/Cloudflare adapter guidance before choosing SSR/hybrid or full static.
2. Set up Wrangler config and separate preview/production environments. Never commit secrets to GitHub.
3. Create and migrate D1 database with schema for users, roles, products, pages, alternatives, links, promotion campaigns, content versions and audit events.
4. Configure optional R2 for media; lock down uploads and avoid public write permissions.
5. Configure admin authentication and server authorization before live data edits.
6. Seed the 50 candidates **as drafts**; publish only validated original content.
7. Set CI checks: lint, TypeScript, unit/integration tests, build, basic accessibility, route tests, and security checks.
8. Link the GitHub repository through Cloudflare's supported Git integration/Workers Builds (or GitHub Actions with Wrangler and properly scoped token).
9. Deploy a preview environment first; verify SEO metadata, admin flows, outbound links, cookie consent, responsive design, and CMS updates.
10. Attach `findbetteralternatives.com` custom domain through Cloudflare DNS/Workers; verify TLS and redirect `www` as chosen.
11. Configure `robots.txt`, canonical URLs, sitemap and Search Console. Enable AdSense code only after account/configuration prerequisites and valid policies. Populate `ads.txt` with real publisher value, never placeholders advertised as active.
12. After sign-off, promote preview to production, run smoke tests and monitor Workers errors/analytics.

## Essential gotchas
- AdSense approval and payments cannot be guaranteed.
- Affiliate tracking URLs should have `rel="sponsored noopener noreferrer"` as appropriate and clear disclosures.
- Clearly distinguish promoted content from editorial rankings and from Google ads.
- Do not launch an open admin panel with demo credentials or disabled authentication.
- Avoid claiming real traffic, verified search volume or ranking for unvalidated listings.

## Deployment dependencies still needed
GitHub repo, Cloudflare account authorization, DNS access, and final verification. Claude Code can perform these steps in the authorized development environment; it must ask before altering live DNS/deploying production.
