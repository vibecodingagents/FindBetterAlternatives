# Content and Database Model

Create migrations and validated TypeScript types for these conceptual entities. Claude must refine normalization, indexing and relationships in Phase 0.

| Entity | Key fields |
|---|---|
| `software` | id, slug, name, tagline, description, website_url, logo_media_id, status, price_model, starting_price_text (verified), license, self_hosted, platforms, last_verified_at, created_at, updated_at |
| `categories` | id, slug, name, description, seo fields, status |
| `software_categories` | software_id, category_id |
| `features` and `software_features` | normalized feature catalogue and support/notes |
| `alternatives` | source_software_id, candidate_software_id, editorial_rank, rationale, status, reviewed_at |
| `comparisons` | id, slug, software_a_id, software_b_id, summary, differences, status, editorial fields |
| `pages` / `guides` | id, slug, type, title, excerpt, structured body blocks, status, seo fields |
| `media` | id, key, filename, mime, bytes, dimensions, alt_text, uploader_id |
| `affiliate_links` | id, software_id, approved_url, partner, button_label, disclosure, active, updated_at |
| `promotion_campaigns` | id, advertiser, software_id nullable, placement, start_at, end_at, priority, creative/media, destination_url, status, paid_status, disclosure_label |
| `ad_slots` | id, placement_key, enabled, publisher_slot_id, reserved_size and responsive behavior |
| `outbound_clicks` | id, software_id, promotion_id nullable, link_type, timestamp, privacy-safe attribution fields |
| `promotion_impressions` | id, promotion_id, timestamp, privacy-safe context and deduplication strategy |
| `users` and `roles` | administrator/editor/viewer, auth identity, active status |
| `revisions` / `audit_logs` | record type/id, actor_id, before/after version or change set, timestamp |
| `site_settings` | branding, navigation, footer, disclosures, analytics/ad configuration |
| `inquiries` | submission/correction/advertiser request, message, status, spam status |

## Publication state
`draft` -> `in_review` -> `published` -> `archived` (with scheduled publishing optional later). Use soft deletion for content and scheduled campaign expiration.

## Database rules
- Unique slugs per type; normalized relations; foreign keys; indexes on slug/status/category/campaign dates.
- Validate URLs, reject unsafe schemes, sanitize or safely render rich text; guard against XSS.
- Admin update endpoints require authorization and optimistic locking/revision checks.
- Track editor identity and time for mutations.
- Marketing claims and comparison ratings require review and source evidence.
- Avoid storing unnecessary personal data; define retention for click logs and inquiries.

## Sample software record (illustrative; no invented claims)
```json
{
  "slug": "example-software",
  "name": "Example Software",
  "website_url": "https://example.com",
  "status": "draft",
  "price_model": "unknown",
  "source_urls": ["https://example.com"],
  "last_verified_at": null
}
```
