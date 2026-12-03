# Product Requirements Document

## Audiences
- Visitors searching for free, open-source, affordable, privacy-focused or self-hosted alternatives.
- Software vendors seeking factual profiles, affiliate partnerships or labeled sponsorships.
- Site administrators and editors maintaining content and promotions.

## Public pages
1. Homepage: search, categories, popular alternatives, promoted slots visibly labeled.
2. Software directory and `/software/[slug]/` profiles.
3. Alternatives pages `/alternatives/[software-slug]/`.
4. Compare pages `/compare/[product-a]-vs-[product-b]/`.
5. Category listing and category detail `/categories/[slug]/`.
6. Free/open-source landing pages (`/free-alternatives/`, `/open-source/`).
7. Migration and editorial guides `/guides/[slug]/`.
8. Site pages: about, contact, privacy, terms, advertising disclosure, affiliate disclosure, editorial policy, corrections policy.
9. Public submit/correction request form (moderated; spam-protected).

## Essential interactions
- Search and filters (platform, price model, license, self-hosted, categories, features).
- Readable side-by-side comparison (facts, limitations, links, last verified date).
- “Visit Website” button: official link or approved affiliate link according to admin settings.
- “View Alternatives” button with internal link.
- Clearly labeled promoted cards and banner placements.
- Responsive, accessible mobile experience.

## Content quality policy
Use original comparisons with explicit rationale, sources and timestamps. All software must have source URL, verification date, and publishing status. Sponsored status must not change editorial rankings without an explicit, visible sponsorship placement.

## Core nonfunctional targets
- Fast Core Web Vitals; avoid third-party script overload.
- Accessible navigation, keyboard interactions and semantic forms.
- Sitemap and metadata; avoid indexing empty or duplicate faceted pages.
- Admin changes versioned and attributed to an actor.
- Clear privacy and advertising notices; no invented testimonials.

## Out of MVP scope
- User accounts/reviews for visitors, AI generation, live third-party software pricing APIs, automated payment gateway, automatic vendor self-service publication, and complex enterprise analytics.

## Launch MVP acceptance
- Fully deployable site and working private admin login.
- Admin can create/edit/publish/unpublish every public page type.
- 10–25 fact-checked example software profiles; a smaller set of genuine alternatives/comparisons.
- Affiliate URL override on selected product buttons.
- Admin-created sponsored promotion with start/end date, disclosure and expiration.
- AdSense slot configuration (real ads only if approved).
- SEO, accessibility, security checks and basic analytics implemented.
