# Monetization Specification

## A. Google AdSense
- Admin can enable/disable selected placements, configure valid publisher and ad-slot IDs, and see placement previews.
- Ad code loaded only with appropriate consent and in accordance with applicable law/policy.
- Add correct `ads.txt` at domain root once approved; do not invent publisher IDs.
- Reserve layout space where useful to reduce cumulative layout shift.
- Keep ads distinct from navigation, editorial recommendations and sponsored listings; never encourage invalid clicks.
- AdSense integration does **not** guarantee account or site approval, fill rate or earnings.
- Placements (each off until a slot ID is entered and enabled): software profile (below alternatives and
  comparisons), category listings (below the cards), guides and content pages (below the content), and the
  alternatives list (after the 3rd alternative, or below the list when there are 3 or fewer). No ads on the homepage,
  comparison, search, sponsored, admin or preview pages, or the About, Privacy and Contact pages.
- Consent: visitors in the EEA, UK and Switzerland (or whose country is unknown) get Google's certified consent
  message (AdSense Privacy & messaging, IAB TCF), which decides on personalized ads; everyone else sees ads only after
  accepting the site banner, and those ads are non-personalized. The Google message can be switched off in admin, which
  falls back to the site banner everywhere. Publish a "European regulations" message in AdSense before enabling ads.

## B. Affiliate buttons
- Default product button goes to official product website.
- Admin may override selected product buttons with an **approved affiliate destination**.
- Persist partner, campaign, destination URL, status and last review.
- Use `rel="sponsored noopener noreferrer"` and appropriate `target` behavior on compensated outbound links.
- Show accessible disclosure on relevant pages (e.g., “We may earn a commission from qualifying links.”).
- Protect against open redirects, malicious URLs and client-side overwrites.
- Track privacy-conscious aggregated clicks; no false attribution or fabricated conversion/revenue numbers.
- Honor network-specific affiliate rules; avoid hiding or altering tracking codes improperly.

## C. Paid promotions
Supported MVP placement types: homepage feature, category feature, clearly marked sponsored alternative card, and banner slot. Admin controls advertiser, destination, content, schedule, status and manual payment verification.

### Editorial integrity
- Always visibly label **Sponsored** or **Advertisement**.
- Keep sponsored slots separate from algorithmic/editorial rankings; do not sell undisclosed rankings or reviews.
- Block creative that imitates interface controls or obscures other content.
- Use `rel="sponsored"` on paid promotional outbound links.

### Expiration
Public query should enforce active status + start/end time on the server, so campaigns disappear at expiry without relying on a redeploy. Confirm timezone handling with UTC storage.

### Metrics
Track promotion impressions and outbound clicks with documented definitions and anti-duplication. Do not claim precise revenue unless imported from accounting/payment sources.

## Future phase
Optional advertiser portal, Stripe or other supported payment provider, invoices and approval workflows — **not** required for the first release.

## Compliance deliverables
Privacy policy, cookies/consent, ads/affiliate disclosures, terms, advertising policy, partner contact. Review relevant laws and advertising platform rules for launch markets.
