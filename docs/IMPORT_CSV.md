# Software CSV import — schema version 1

Upload in **Admin → Bulk import** (`/admin/import/`), or load the launch seed locally with `npm run seed:import`.
Both use the same code (`src/lib/import/`). A template is downloadable from the import screen.

## File rules

- UTF-8 (with or without BOM), RFC 4180 CSV, first line is the header. Up to **500 rows** and **1 MB** per file.
- Header names are case-insensitive. Unknown columns are ignored with a warning.

## Columns

| Column         | Required | Notes                                                                                     |
| -------------- | -------- | ----------------------------------------------------------------------------------------- |
| `name`         | yes      | Max 120 characters.                                                                       |
| `slug`         |          | Generated from the name when blank. Lowercase letters, numbers, single hyphens; max 80.   |
| `category`     |          | Matched to an existing category by slug or name; unknown categories are created as drafts. |
| `official_url` |          | `http(s)` only. Blank is allowed and the draft is flagged "needs verification".           |
| `tagline`      |          | Max 160.                                                                                  |
| `summary`      |          | Max 2000. Must be original editorial text before publishing.                              |
| `price_model`  |          | `unknown`, `free`, `freemium`, `paid`, `subscription`, `one_time`, `open_source`, `contact_sales`. |
| `license`      |          | Max 80.                                                                                   |
| `platforms`    |          | Separated by `\|` or `;`: `web`, `windows`, `macos`, `linux`, `ios`, `android`, `browser_extension`, `api`, `self_hosted`. |
| `source_url`   |          | Evidence URL(s), separated by `\|`.                                                       |

Tolerated but **never applied** (kept for compatibility with `data/seed-products.csv`): `editorial_status`, `publish`,
`price`, `affiliate_url`, `affiliate_disclosure_required`, `sponsored`, `source_urls`. A meaningful value produces a
warning. `trend_evidence` is stored only as a private editor note, marked unverified.

## What happens

1. **Dry run.** Every row is validated and classified; nothing is created:
   - `new`: no matching record.
   - `duplicate`: an exact repeat of an existing record or of an earlier line in the same file. Skipped.
   - `conflict`: matches an existing record (by slug, normalized website, or normalized name) but some provided field
     differs, matches several records, matches a record in the trash, or collides with an earlier line. Shown with a
     field-level diff. **Never merged**: resolve it by editing the record manually.
   - `invalid`: line-specific errors.
2. **Error report.** "Download error report" exports every invalid, conflict and duplicate row with its original line
   number, the problem, and the original values (spreadsheet formulas are neutralized).
3. **Approve**, then **Create drafts**. Rows are committed in batches of 50; each batch is a single atomic D1
   transaction, and each row records its committed state, so an interrupted import can be retried safely without
   creating duplicates. Rows that match a record created after the preview are reclassified, not imported.
4. Every imported product is a **draft** flagged "needs verification", with revision 1 and an audit entry. Existing
   records, prices, affiliate links and promotions are never changed by an import.

## Logos after an import

**Admin → Bulk import → fetch logos** (`/admin/import/logos/`) downloads each product's own icon from its official
website for products that have a website but no logo (drafts only by default). For each product the site reads the
page's icon links and web app manifest, then tries `/apple-touch-icon.png`, `/favicon.png` and `/favicon.ico` (a PNG
inside an ICO is extracted). It keeps the largest PNG, JPEG, WebP or AVIF image, preferring 64 px or more and
accepting 48 px when nothing larger exists; SVG-only icons are skipped because the media library refuses SVG.
Products on a shared company website (for example `adobe.com/products/…`, `developer.apple.com`,
`visualstudio.microsoft.com`) are skipped, because those pages carry the company's icon rather than the product's.
Each logo is stored in the media library with a rights note naming the exact source URL and date, and attached with a
normal audited edit. Products are processed three per request; the page reports every product it could not handle so
an editor can upload those logos by hand. Only public `http(s)` hosts are fetched, responses are size-capped and the
image type is decided from the bytes. Check each logo when reviewing the draft: a few icons are white on a
transparent background and look empty on the white tile.

## Shared domains

Some companies host several products on one domain. For `adobe.com`, `microsoft.com`, `google.com`, `apple.com`,
`atlassian.com`, `zoho.com`, `jetbrains.com`, `aws.amazon.com`, `github.com`, `figma.com`, `proton.me`,
`freshworks.com` and a few others, the first path segments are part of the website identity, so `proton.me/mail` and
`proton.me/pass` are different products rather than a conflict.
