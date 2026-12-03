# Editable CMS and Future Page Expansion

## Fundamental decision
The website must allow nontechnical editors to add and update pages **after launch without editing GitHub code**. Store editable content in Cloudflare D1, media in R2, and provide server-side protected CRUD via Cloudflare Workers. Astro can pre-render stable marketing pages and SSR dynamic page routes for immediately published CMS content. Alternatively use a re-build webhook for static content; do **not** mix the two without an explicit publish lifecycle.

## Public content types and their future templates
1. Software profile `/software/{slug}/`
2. Alternatives `/alternatives/{slug}/` or `/{product}-alternatives/` (choose a single canonical pattern)
3. Side-by-side `/compare/{a}-vs-{b}/`
4. Category `/categories/{slug}/`
5. Editorial article `/guides/{slug}/`
6. Free/open-source collection `/collections/{slug}/`
7. General content page `/pages/{slug}/`
8. Sponsored destination `/sponsored/{slug}/`, subject to disclosure and review

## Admin: Add New Page
- Global **Create** button: select page template, title, URL slug, category and status.
- Visual content editor with blocks (headings, paragraphs, software cards, tables, FAQs, images, CTA buttons); rich text is sanitized against XSS.
- Live preview (requires authorization) separate from public rendering.
- Draft / Scheduled / Published / Archived states; prevent unpublished pages from indexing.
- SEO fields: meta title/description, canonical, noindex, image alt text, breadcrumb, structured data appropriate to page.
- Shared headers/footers and page components editable as global settings.
- Revision history, audit trail, rollback, user roles, accidental deletion protection.
- Slug uniqueness, automatic redirects on slug changes, pagination and related-links validation.
- Publish -> immediately visible via SSR, with cache purge/revalidation and sitemap update; or trigger and monitor a GitHub/Cloudflare rebuild for SSG-only pages.

## Admin: Add New Software
Create product, attach alternatives, compare features, link official homepage, optional affiliate destination, pricing verification date, images, and sponsorship campaign. Product edits must update associated lists/cards without duplicating data.

## Permissions
Admin = full control; Editor = content; Monetization Manager = campaigns/affiliate placements; Reviewer = approve content. Authentication, sessions, server-side role checking, CSRF defenses, audit logs, rate limits, credential recovery, and secrets management are mandatory before opening admin to the internet.

## MVP acceptance tests
- Admin adds a new software item and publishes an original profile; it appears in navigation/search/sitemap as intended.
- Admin creates a new comparison/guide page with no Git changes.
- User without rights cannot edit/publish or access drafts.
- Unpublished pages do not appear in search engines or public APIs.
- Editing a product updates associated cards.
- Changing a slug preserves correct redirect behavior.
