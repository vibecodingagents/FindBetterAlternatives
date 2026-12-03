# Admin Panel — Full Editable CMS

## Authentication & roles
- Admin: all CMS/settings/monetization functions.
- Editor: create/edit/publish assigned content based on granted permissions; no secret/billing control.
- Viewer: read-only analytics/reports.
- Secure login through established auth solution compatible with Cloudflare; server session handling, MFA option, account recovery, session revocation and CSRF controls where relevant.

## Navigation
```text
/admin
├── dashboard
├── pages (homepage, custom, legal)
├── software (list, add, edit, verify, publish)
├── alternatives (relationships and editorial ordering)
├── comparisons (editor and feature matrices)
├── categories and filters
├── guides and blog
├── media library
├── monetization
│   ├── adsense settings and slots
│   ├── affiliate links and outbound clicks
│   ├── sponsors/advertisers
│   └── promotion campaigns and reporting
├── SEO (titles, descriptions, canonical, redirects, sitemap status)
├── inquiries (software submissions, corrections, advertising)
├── users, roles and audit logs
└── site settings (branding, navigation, footer, disclosures)
```

## Standard content editor
Every editable public page type needs:
- Title, slug, structured body blocks, excerpt, featured media, SEO metadata, canonical/OG image as appropriate.
- Draft/save, validation, preview, publish/unpublish, version history, last editor and timestamp.
- Safe rich-text editor without arbitrary script injection.
- Reusable content sections (hero, cards, tables, FAQ, CTAs) as typed blocks.
- Preview shows the real public template, including promotional placeholders.

## Software editor
- Official URL, screenshots/logo, product positioning, pricing model, platforms, categories, licensing, features and sources.
- Related alternatives and ranking rationale.
- Affiliate toggle and URL (only if an actual partner relationship exists).
- Verification date and editorial review checklist.

## Promotion editor
- Sponsor identity, creative, placement, destination, start/end timestamps, manual payment status, disclosure.
- Preview; enforce scheduling and max slots; automatic expiration.
- Paid placements are separate from organic ranking controls.

## Dashboard
- Content counts by status, overdue verifications, expiring campaigns, inbound requests, affiliate clicks and sponsored impressions.
- Revenue reporting is manual/estimated until verified integrations exist; never display fabricated financial totals.

## Acceptance tests
Create, edit, preview, publish, unpublish and restore content; validate URL/HTML; block unauthorized editors; confirm new content appears on public pages as per publishing strategy; confirm promotion starts/expires correctly.
