# How it fits together

- `app/` is the Next.js site: pages, login (Better Auth) and the API routes. Most writes go through `/api/actions/:action`.
- `lib/` holds the logic, mostly plain SQL against Postgres.
- `scripts/worker.ts` runs background jobs (pg-boss): checking uploads, building download ZIPs, publishing.
- `scanner/` checks ZIPs and images. In Docker it has no network and no database or storage credentials, and talks to the worker over a Unix socket.
- `pages-site/` is a static build of the public catalog for GitHub Pages. It calls the main server for data and sign-in.

## A release

Draft, submitted, scanned, reviewed, approved, published. Files over 50 MiB are sent in pieces and joined in storage. Uploads go to a private quarantine bucket. Mod ZIPs reach the delivery bucket only after approval. Screenshots, icons and avatars are redrawn by the scanner and put there as soon as they pass, and the app shows screenshots from unpublished releases only to the team and staff. A release is locked once submitted. The publish job rechecks its state before finishing, so a late or duplicate job can't publish something that was withdrawn.

Takedowns stop new download links right away. Links already handed out expire within 45 seconds.

Editing a published listing (text, art, dependencies) needs its own moderator approval. The ZIPs don't change.

## Modpacks

A modpack is a list of dependencies. They're resolved by SemVer, newest first, and exported as JSON (`"format": "beastyard-modpack"`) with exact versions. Resolving cleanly doesn't mean the mods work together in game.

## Database

Migrations are in `db/` and run in order with `npm run migrate`.

- `catalog_search` has one row per public package, pointing at the release shown. It's updated in the same transaction as publishing or hiding.
- `public_catalog`, `release_trust` and `release_gallery` are views used for public reads.
- `audit_events` is append-only.
- Profiles can outlive their account so old releases keep an author.
- Before deleting a stored file as an abandoned upload, check `uploads`, release icons, release archives and `release_bundles` for it. Icons can also be referenced by `listing_edits` (kept with past and pending edits) and by `releases.archive_inspection` (read from an uploaded Thunderstore ZIP).
