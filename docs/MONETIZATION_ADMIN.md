# Operating monetization (admin guide)

This is how the rules in [`MONETIZATION.md`](MONETIZATION.md) are implemented and run. Every screen lives under
`/admin/monetization/`. Viewers and editors can read these screens but only the `admin` and `monetization` roles can
change them; each change is written to the audit log.

## Outbound links

- Product buttons link to `/go/{slug}/?from={placement}`. The Worker looks up the destination: an **active, verified**
  affiliate link if one exists, otherwise the official website. Only published products resolve; anything else is 404.
- Promotion cards link to `/go/promo/{id}/`, which resolves only while the campaign is live.
- Redirects are `302` with `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow` and `Referrer-Policy:
  no-referrer`. The destination is never read from the request, so these are not open redirects.
- Clicks are counted as daily totals per product/promotion, link type and placement. No IP address, cookie or user ID
  is stored. Requests whose user agent looks like a bot, crawler or headless browser are not counted.

## Affiliate links (`/admin/monetization/affiliates/`)

1. Add the link with the partner name, the exact `https://` URL the partner issued and a disclosure. It is created
   **inactive**.
2. Record the **partnership verified on** date only after the partnership is actually confirmed. Activation is
   refused without it.
3. Activate. Only one active link per product; activating one deactivates the others.
4. Editing a link deactivates it again, so a changed destination is never live without a fresh activation.

The public page then shows the button label (default "Visit official website"), `rel="sponsored"` on the link and the
disclosure next to it. Alternatives and comparison pages mark affiliate links and show the site-wide affiliate
disclosure from Settings. Commission rates are not stored or displayed.

## Paid promotions

1. Add the advertiser (`/admin/monetization/advertisers/`). Contact details are only visible in admin.
2. Create a campaign (`/admin/monetization/promotions/new/`): placement, target page (for category features and
   sponsored alternatives), headline, short text, optional image from the media library, `https://` destination,
   label (Sponsored / Advertisement), UTC start and end, payment status and invoice reference. New campaigns are drafts.
3. Activate it from the campaign page. Activation is refused for campaigns that have already ended and when the
   placement's slots are fully booked for an overlapping period.

| Placement               | Where                                   | Slots |
| ----------------------- | --------------------------------------- | ----- |
| `home_feature`          | Homepage, after the hero                | 3     |
| `category_feature`      | First page of the chosen category       | 2     |
| `sponsored_alternative` | Alternatives page of the chosen product | 1     |
| `banner`                | Software profiles, after the sources    | 1     |

A campaign is public only while **status = active**, **payment = paid or waived** and **start ≤ now < end**. This is
checked in SQL on every request, so a campaign disappears on time without a deploy or scheduled job. The campaign page
shows "Live now" or the reason it is not live, and a preview of the card. Sponsored units sit in their own labeled
box and never change the order of editorial lists. Impressions are counted server-side (bots and previews excluded).

The overview page lists campaigns ending within seven days, clicks for the last 30 days and per-campaign impressions
and clicks.

## Google AdSense (`/admin/monetization/ads/`)

- Enter the publisher ID from **your own approved AdSense account** (`ca-pub-` followed by 16 digits). `/ads.txt` is
  generated from it and is empty until it is set.
- Enable AdSense, then configure each slot (software sidebar, list inline, article inline) with its ad unit slot ID,
  format and reserved height (reserving space avoids layout shift).
- The AdSense script loads only when AdSense is enabled, at least one slot is configured **and** the visitor accepted
  advertising in the consent banner or on the Cookie settings page (cookie `fba_consent`, 180 days). Ads are requested as non-personalized. Admin,
  preview, search and sponsored pages never show ads.
- The Content-Security-Policy only allows Google's ad domains on public pages for visitors who accepted ads.

### Before enabling ads in production

- Publish a privacy policy page at `/privacy/` (the consent banner links to it) that describes AdSense cookies.
- For visitors in the EEA, UK and Switzerland, Google requires a certified consent management platform (CMP). The
  built-in banner is a minimal first-party consent gate; confirm with your legal adviser whether you need a certified
  CMP before switching ads on for those regions.
