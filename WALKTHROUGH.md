# How the Beastyard code works

## Contents

1. [The big picture](#1-the-big-picture)
2. [Words that come up a lot](#2-words-that-come-up-a-lot)
3. [A mod, from upload to download](#3-a-mod-from-upload-to-download)
4. [The rest of the features](#4-the-rest-of-the-features)
5. [The database](#5-the-database)
6. [File by file](#6-file-by-file)
7. [How the site protects itself](#7-how-the-site-protects-itself)
8. [Where to look when you want to change something](#8-where-to-look-when-you-want-to-change-something)

## 1. The big picture

Beastyard is several small programs that run side by side. Docker Compose starts them all together from [compose.yaml](compose.yaml).

```
        visitor's browser
               |
               v
   web  (Next.js: pages and API)
     |             |            \
     v             v             v
   db           storage         mail
 (Postgres)   (file buckets)  (sends account emails)
     ^             ^
     |             |
   worker  (background jobs)
     |
     v   private socket, no network
   scanner  (checks ZIPs and images)
     ^
     |
   signatures  (keeps the virus definitions fresh)
```

| Program | What it does | Code |
| --- | --- | --- |
| web | Shows every page and handles every button press and upload | `app/`, `lib/` |
| worker | Does the slow work after the web app has already answered: scanning, publishing, resizing images | [scripts/worker.ts](scripts/worker.ts) |
| scanner | Opens uploaded files, which are the dangerous part, inside a locked-down container | [scanner/scan.py](scanner/scan.py) |
| db | Stores accounts, mods, reviews and everything else that isn't a file | `db/*.sql` describes it |
| storage | Holds the files. Locally this is SeaweedFS, which speaks the same language as Amazon S3 | [lib/storage.ts](lib/storage.ts) talks to it |
| mail | Locally this is Mailpit, which catches emails so you can read them at port 8025 | [lib/mail.ts](lib/mail.ts) writes them |
| migrate, buckets | Run once at startup to set up the database tables and file buckets | `scripts/` |
| signatures | Downloads ClamAV virus definitions | [scanner/freshclam.conf](scanner/freshclam.conf) |

The web app never talks to the scanner. It leaves a note in the database, and the worker picks it up.

### The two file buckets

This idea explains a lot of the code.

- The **quarantine** bucket holds everything exactly as it was uploaded. Nothing in it is trusted.
- The **delivery** bucket holds only what the site has produced or approved: scanned images, icons and published ZIPs.

Public downloads only come from delivery. A file gets there by passing through the worker.

### The languages

- TypeScript (`.ts`) is JavaScript with types. `.tsx` files also contain the page markup.
- Next.js is the framework. A file's folder decides its web address: `app/browse/page.tsx` is `/browse`, and `app/mods/[namespace]/[slug]/page.tsx` handles every mod page, with the bracketed parts filled in from the address.
- SQL is how the code reads and writes the database. It is written out by hand here, so you can see every query.
- Python is used only for the scanner.

## 2. Words that come up a lot

| Word | Meaning here |
| --- | --- |
| package | A mod as a whole. It has a name, a category and an owner team |
| release | One version of a package, such as 1.2.0. Review and download happen per release |
| team | The owner of packages. Every user gets a personal team, and can make shared ones |
| slug / handle | The short lowercase name used in addresses |
| namespace | The team's slug, as in `/mods/<namespace>/<slug>` |
| profile | Your public identity. Separate from the login account (email and password) |
| staff | A moderator or an admin |
| server component | A page part that runs on the server and sends finished HTML. It can query the database directly |
| client component | Starts with `"use client"`. Runs in the browser, so it can react to clicks and typing |
| API route | A `route.ts` file. It returns data or a file instead of a page |
| transaction (`tx`) | A group of database changes that all happen or none do |
| revision | A number that goes up each time a draft changes. A save with an old number is refused, so two tabs can't silently overwrite each other |
| hash (SHA-256) | A fingerprint of a file or value. If the file changes, the fingerprint changes |

## 3. A mod, from upload to download

### The states a release moves through

```
draft -> submitted -> validating -> review -> approved -> published
                          |            |
                          v            v
                 validation_failed   changes_requested / rejected
                                          (editable again, can resubmit)

published -> withdrawn   (the creator pulled it)
any state -> takedown    (staff pulled it)
```

The creator can only edit in `draft`, `validation_failed`, `changes_requested` and `rejected`. The list is called `editable` in [lib/releases.ts](lib/releases.ts), and that file is the heart of the project.

### Step 1: start a package

In Creator Studio ([app/studio/page.tsx](app/studio/page.tsx)) the creator picks a team, name and category. The browser sends this to `/api/actions/draft`, and `createDraft` adds one row to `packages` and one to `releases` with the state `draft`.

Almost every button on the site works this way. There is a single write endpoint, [app/api/actions/[action]/route.ts](app/api/actions/[action]/route.ts). For each request it:

1. checks the request came from your own site (`sameOrigin`)
2. reads the JSON, with a size limit (`jsonBody`)
3. checks the user is signed in with a verified email (`verifiedSession`)
4. counts it against a rate limit of 160 per minute (`rate`)
5. validates the fields with zod, a library that rejects wrongly shaped data
6. calls a function in `lib/` that does the work

The lib function then checks permissions again inside its transaction (`assertActiveActor`, `ownedRelease`). So someone who was banned half a second ago still gets refused.

### Step 2: write the listing

The editor lives in [app/ui/draft.tsx](app/ui/draft.tsx). `DraftEditor` saves by itself 700 ms after you stop typing, one save at a time, and keeps track of the revision number. It has two modes:

- visual, where you click parts of a real looking mod page and edit them ([app/ui/visual-editor.tsx](app/ui/visual-editor.tsx))
- technical, a plain form

Every field a listing can have is defined once, in `releaseData` in [lib/model.ts](lib/model.ts): title, summary, description, compatibility, AI disclosure, colors, dependencies and so on, each with its length limit. All of it is stored as one JSON column on the release.

### Step 3: upload the ZIP

1. The browser asks for permission with `/api/actions/upload`. `newUpload` in [lib/storage.ts](lib/storage.ts) checks the size (250 MiB for ZIPs, 12 MiB for images), the daily quota (1 GiB and 50 files in 24 hours) and that no other upload of that kind is in progress. It returns an address containing a signed "ticket" that only works for this user and this file.
2. The browser sends the file to that address ([app/api/uploads/[id]/route.ts](app/api/uploads/[id]/route.ts)).
3. `storeUpload` streams it into quarantine, counting bytes and computing the SHA-256 as it goes. Too many or too few bytes and the upload fails.
4. `recordUpload` attaches the file to the release and writes a job note called `inspectArchive`.

Files over 50 MiB are sent in 50 MiB pieces and joined at the end ([app/ui/upload-transfer.ts](app/ui/upload-transfer.ts), `storeUploadPart`, `finishUpload`). This is because Cloudflare refuses single requests over 100 MB.

### How job notes work (the "outbox")

The note goes into a database table called `outbox`, in the same transaction as the change that caused it. The worker checks that table every 750 ms and moves each note into a job queue (a library called pg-boss, which also lives in Postgres). The point is that you can never get the change without the job, or the job without the change.

A failed job is retried up to 8 times with growing delays. If it still fails, `markExhausted` puts the release into a state the creator can recover from and tells them why.

### Step 4: the quick look

The worker's `inspectArchive` sends the ZIP to the scanner. This does not run the virus scan. It checks the ZIP's structure and, if it is a Thunderstore ZIP, reads the manifest, README, changelog and icon so the editor can offer to import them. The creator picks which fields to take.

### Step 5: submit

`submit` refuses unless all of these are true:

- the draft hasn't changed since the page loaded
- an AI disclosure is chosen and confirmed
- nothing required is missing (`releaseGaps` lists what is)
- there is a version number that hasn't been used
- there is a ZIP (modpacks don't need one)
- no uploads are still processing
- every Beastyard dependency exists and is public

Then the state becomes `submitted` and a `validate` note is written.

### Step 6: the real scan

The worker's `validate` streams the exact stored version of the file to the scanner. In [scanner/scan.py](scanner/scan.py):

- `checked_members` rejects more than 5,000 entries, paths that try to escape the folder or that Windows can't handle, links, duplicate names, encrypted ZIPs, archives inside the archive and "zip bombs" (tiny files that expand enormously).
- `scan_zip` unpacks into numbered temporary files, so the uploader's file names are never used on disk, and runs ClamAV over them. It also notes which files are executable, such as `.dll`. That is information for the reviewer, not a rejection, since mods are often DLLs.
- If the virus definitions are more than 7 days old it refuses to scan at all.

The worker adds one check of its own for Thunderstore ZIPs: every dependency in the manifest must also be declared in the listing. The result is `review` or `validation_failed`.

The scanner answers 422 for "this file is bad" and 503 for "I couldn't check it". Only the second is retried.

### Step 7: a moderator reviews it

Submissions appear in [app/moderation/page.tsx](app/moderation/page.tsx). The moderator opens the release's studio page, can download the scanned ZIP, and chooses approve, request changes or reject, with a reason. That download is sent through the web app ([app/api/review-files/[id]/route.ts](app/api/review-files/[id]/route.ts)) after checking the person is staff, so the quarantine bucket never has to be reachable from the internet. `reviewRelease` won't let anyone review their own team's mod. Approval writes a `publish` note.

### Step 8: publish

The worker's `publish` builds the downloads in the delivery bucket:

| File | Contents |
| --- | --- |
| `mod.zip` | Just the mod files. This is the main download button |
| `beastyard.zip` | The mod files in a `mod/` folder, plus a generated README, manifest and icon |
| `thunderstore.zip` | A Thunderstore style package. Only built if there is an icon, the version looks like 1.2.3, the summary is at most 250 characters, required dependencies are exact Thunderstore versions, and no file names clash |

The rules for the last two are in [lib/package-formats.ts](lib/package-formats.ts). Then the release becomes `published`, `refreshCatalog` adds it to search, and followers get a notification.

### Step 9: someone downloads it

The button points at `/api/downloads/<release id>` ([route](app/api/downloads/[id]/route.ts)). It counts the download once per visitor per day, then redirects to a temporary storage link that expires after 45 seconds. The visitor is stored only as a keyed hash that includes the date, so the table on its own doesn't reveal names or IP addresses.

The file is named `Team-Title-1.2.3.zip`, matching the pattern Thunderstore install guides already use.

## 4. The rest of the features

### Accounts and signing in

A library called Better Auth does the login work, configured in [lib/auth.ts](lib/auth.ts): passwords of at least 12 characters, email verification required, links that expire after an hour, sessions that last 7 days. The database does not record the IP address or browser of a session.

Email and password is the only way to sign in.

After verifying, a user creates a profile. `createProfile` in [lib/accounts.ts](lib/accounts.ts) also makes their personal team.

Deleting an account (`deleteAccount`) asks for the password, requires shared teams you own to be handed over or archived first, withdraws unpublished work and removes personal data. Published mods stay available under the old name.

### Who can do what

| Person | Can |
| --- | --- |
| Visitor | Browse and download |
| Verified member | Upload, review, post, favorite, follow, make collections, report |
| Team collaborator | Work on the team's releases |
| Team owner | Also invite, remove, transfer, archive and deprecate |
| Moderator | Review submissions and listing edits, handle reports and appeals, feature or hide packages, suspend or ban members, record test results |
| Admin | Also change roles and act on staff |

Your first admin is made from the command line with `grant-admin` ([scripts/operator.ts](scripts/operator.ts)).

Pages are guarded by [lib/page-auth.ts](lib/page-auth.ts). Someone who isn't staff gets "not found" on moderation pages.

### Browsing and search

`browse` in [lib/catalog.ts](lib/catalog.ts) builds one database query from the search box and filters, 18 results a page. Search matches whole words, word beginnings, fragments and near misspellings.

The default order is "best match, then quality". The quality score adds:

- a bonus or penalty for the trust label (verified +3, broken -10, deprecated -12)
- recent downloads and favorites, scaled down so huge numbers don't swamp everything
- a weighted rating, which treats every mod as if it started with five 3-star reviews, so one 5-star review can't put it on top
- a small boost for anything published in the last 90 days

"Trending" compares this week's downloads with this month's. The `/ranking` page describes the scoring to visitors in plain words, so update it if you change the scoring.

Search only looks at a table called `catalog_search`, which holds one row per public package pointing at the release to show. `refreshCatalog` keeps it correct whenever something is published, withdrawn or hidden.

### Trust labels

Staff record test results on a published release (`recordEvidence`): game build, loader, platform, steps, result and date. The newest record gives the label: unverified, community tested, verified, needs attention or broken.

Two labels appear automatically. "Deprecated" comes from the package being marked as such. "Outdated" replaces verified or community tested after 180 days, or if you keep a list of supported game builds (`operator target add`) and the tested build isn't on it. This is calculated by a database view when read, so nothing has to run on a schedule.

### Updating a mod

"New version" (`newVersion`) copies the listing and screenshots into a fresh draft with an empty changelog. It goes through the same steps as the first release. The old version stays downloadable.

### Editing a published listing

Text, images, icon, colors and dependencies of the current release can be changed without a new version, through [lib/listing-edits.ts](lib/listing-edits.ts). The AI disclosure cannot. The change waits for a different moderator, who sees before and after side by side ([app/ui/listing-changes.tsx](app/ui/listing-changes.tsx)). The old listing stays up until approval. If a newer version is published in the meantime, the edit is marked superseded.

### Community

All in [lib/community.ts](lib/community.ts).

- Reviews: one per person per package, and not on your own team's mods.
- Threads: either an issue (with a status and an "I have this too" count) or a discussion.
- Favorites and follows decide who is notified of new releases.
- Collections are ordered lists of packages, public or private.

### Moderation

Mostly [lib/moderation.ts](lib/moderation.ts).

- Reports can target a package, review, thread, comment or profile. A moderator dismisses, records or hides. Hiding a package also sends its pending releases back.
- Package actions: feature, deprecate, hide and their opposites.
- Profile actions: suspend until a date, ban, clear, change role.
- Appeals: a person can appeal a decision against them, even while banned. A different moderator writes the outcome. That only records a decision: undoing the original action is a separate step.
- Audit log: every important action is recorded, and the database itself blocks editing or deleting these records.
- Announcements show as a banner until the visitor dismisses it.

### Modpacks

A modpack is only a list of dependencies, with no ZIP. [lib/pack-solver.ts](lib/pack-solver.ts) picks one version of each mod so that all requirements agree, trying newest first and backing up when it hits a conflict. [lib/modpacks.ts](lib/modpacks.ts) fetches the candidates. Visitors export the result as a JSON file, which can be imported into another modpack draft. Thunderstore-only mods can't be part of one.

### Connections to Thunderstore

- Existing Thunderstore ZIPs can be uploaded and their details imported.
- Publishing can produce a Thunderstore format package.
- Dependencies can point at Thunderstore mods, written `ts:Team/Package`.

### Closed beta

Setting `BETA_PASSWORD` turns on a gate in [proxy.ts](proxy.ts), which runs before most requests. Without the right cookie, a browser sees the password page and anything else gets a "401 not allowed" answer. The cookie lasts 30 days, and changing the password logs every tester out. Uploads skip the gate for a technical reason, but they already require a signed-in account. The GitHub Pages front end can't hold that cookie, so while the beta is on it forwards visitors to the main site.

### The optional GitHub Pages front end

GitHub Pages can only serve fixed files, so [pages-site/](pages-site/) is a second, smaller front end that runs entirely in the browser and asks your real server for data through `/api/pages/...`. It reuses the same page components, with [scripts/build-pages.mjs](scripts/build-pages.mjs) swapping Next's links for its own. It handles browsing, mod pages, downloads, sign-in and favorites. Everything else links to the main site.

Signing in is the clever part, because the two sites have different addresses and can't share a cookie:

1. The Pages site makes a random secret, keeps it, and opens your server's `/pages-connect` window with only a hash of it.
2. The user signs in there, on your server. The Pages site never sees the password.
3. The server sends back a one-time code that lasts 90 seconds.
4. The Pages site trades the code plus the original secret for a token that lasts an hour.

A stolen code is useless without the secret. The token is kept in memory only, so refreshing the page signs you out there. The code is in [pages-site/session.ts](pages-site/session.ts) and [lib/pages-access.ts](lib/pages-access.ts).

## 5. The database

The `.sql` files in [db/](db/) are migrations: numbered changes applied in order, once each, by [scripts/migrate.ts](scripts/migrate.ts). To change the database you add a new file. Don't edit an old one, because databases that already ran it won't run it again.

| Group | Tables |
| --- | --- |
| Login (used by Better Auth) | `user`, `session`, `account`, `verification` |
| People | `profiles`, `teams`, `team_members`, `team_invites`, `preferences` |
| Mods | `packages`, `releases`, `dependencies`, `release_bundles`, `uploads`, `listing_edits` |
| Testing | `verification_evidence`, `supported_targets` |
| Community | `reviews`, `review_votes`, `threads`, `comments`, `confirmations`, `favorites`, `follows`, `collections`, `collection_items` |
| Moderation | `reports`, `appeals`, `audit_events`, `announcements` |
| Behind the scenes | `catalog_search`, `outbox`, `notifications`, `download_events`, `rate_limits`, `search_history`, `worker_status`, `pages_grants`, `schema_migrations` |

A "view" is a saved query that behaves like a table. The two important ones are `release_trust` (works out the label) and `public_catalog` (everything a visitor may see, with download counts and ratings). Public pages read from `public_catalog`, which leaves out hidden packages and unpublished releases.

One pair of columns is easy to confuse: `releases.package_icon_key` is the icon chosen on the draft, and `releases.icon_key` is the icon shown to the public.

| Migration | Added |
| --- | --- |
| 001 | The original tables and views |
| 002 | Locks the audit log |
| 003 | Icons and avatars |
| 004 | Worker heartbeat |
| 005 | Tables for a Thunderstore listing copy, since removed |
| 006 | ZIP formats and bundles |
| 007 | Listing edits |
| 008 | Editable galleries |
| 009 | GitHub Pages sign-in |
| 010 | Uploads in pieces |
| 011 | Drops the tables from 005 |

## 6. File by file

### The root folder

| File | What it is |
| --- | --- |
| [package.json](package.json) | Libraries used and the `npm run` commands |
| [next.config.ts](next.config.ts) | Security headers sent with every response |
| [proxy.ts](proxy.ts) | The closed beta gate |
| [compose.yaml](compose.yaml) | The local setup |
| [Dockerfile](Dockerfile) | Builds the image that web, worker and migrate share. It runs as a non-administrator user |
| `.env.example` | The settings you copy into `.env` |
| `Start BEASTYARD.cmd` | Windows menu for the local setup |
| `Start Public BEASTYARD.cmd`, `Start BEASTYARD on Cloudflare.cmd` | Open the public hosting menu |
| `tsconfig*.json`, `.prettierrc.json`, `.prettierignore` | Type checking and code formatting settings |
| `.gitignore`, `.gitattributes`, `.dockerignore` | What to leave out of git and Docker builds |

The commands you'll use most:

| Command | Does |
| --- | --- |
| `docker compose up --build` | Starts everything |
| `npm run dev` | Web app with live reload (needs the other services running) |
| `npm run typecheck` | Finds type mistakes |
| `npm test` | Quick tests |
| `npm run test:e2e` | Full browser tests |
| `npm run operator -- <command>` | `grant-admin`, `target add` or `remove`, `health`, `check-mail`, `init-local-storage` |

### lib/ (the rules of the site)

Pages and API routes should stay thin and call into here.

| File | Responsibility |
| --- | --- |
| [releases.ts](lib/releases.ts) | Drafts, submit, review, publish bookkeeping, withdraw, test evidence. Also the shared helpers `audit`, `notify`, `enqueue` |
| [storage.ts](lib/storage.ts) | All uploads, file buckets and download links |
| [model.ts](lib/model.ts) | Categories, labels, limits and the shapes of valid data |
| [auth.ts](lib/auth.ts) | Login setup and "who is this?" (`viewer`, `actor`, `isStaff`) |
| [auth-schema.ts](lib/auth-schema.ts) | Describes the login tables to Better Auth |
| [page-auth.ts](lib/page-auth.ts) | Page guards: `signedIn`, `creator`, `moderator` |
| [db.ts](lib/db.ts) | Database connection, `one`, `rows`, `tx` |
| [errors.ts](lib/errors.ts) | `Problem` errors, turned into safe messages. Unexpected errors show nothing internal |
| [http.ts](lib/http.ts) | Origin check, body limit, keyed hashing, rate limit |
| [accounts.ts](lib/accounts.ts) | Profiles, teams, account deletion |
| [community.ts](lib/community.ts) | Reviews, threads, favorites, follows, collections |
| [moderation.ts](lib/moderation.ts) | Reports, package and profile actions, appeals |
| [catalog.ts](lib/catalog.ts), [catalog-links.ts](lib/catalog-links.ts) | Search, sorting, home page rows, suggestions, mod addresses |
| [listing-edits.ts](lib/listing-edits.ts) | Requesting and reviewing edits to published listings |
| [listing-fields.ts](lib/listing-fields.ts) | Which fields are editable and what changed |
| [listing-media.ts](lib/listing-media.ts) | Gallery order, cover and background checks |
| [listing-preview.ts](lib/listing-preview.ts) | Assembles the data for a preview |
| [release-appearance.ts](lib/release-appearance.ts) | A creator's page colors. Falls back when a color would be unreadable |
| [package-formats.ts](lib/package-formats.ts) | Download names, Thunderstore import and export rules |
| [draft-archive.ts](lib/draft-archive.ts) | Status of the draft's ZIP, switching it to Thunderstore format |
| [pack-solver.ts](lib/pack-solver.ts), [modpacks.ts](lib/modpacks.ts), [pack-format.ts](lib/pack-format.ts) | Modpack solving and import |
| [pages-access.ts](lib/pages-access.ts), [pages-catalog.ts](lib/pages-catalog.ts) | Sign-in and trimmed public data for the GitHub Pages front end. `pagesHome` also feeds the main home page |
| [mail.ts](lib/mail.ts) | The verification and password reset emails |
| [beta.ts](lib/beta.ts) | The beta cookie |
| [serve-image.ts](lib/serve-image.ts) | Sends a stored image to the browser |

### app/ (pages)

| Address | File or folder | Page |
| --- | --- | --- |
| every page | [layout.tsx](app/layout.tsx) | Header, menu, announcement, footer, theme |
| `/` | `page.tsx` | Home |
| `/browse`, `/maps` | `browse/`, `maps/` | Search and filters |
| `/mods/<team>/<mod>` | [mods/](app/mods/[namespace]/[slug]/page.tsx) | The mod page and its tabs |
| `/studio` | [studio/page.tsx](app/studio/page.tsx) | Your releases and "new package" |
| `/studio/releases/<id>` | [studio/releases/](app/studio/releases/[id]/page.tsx) | Editor for creators, review desk for staff |
| `/studio/releases/<id>/edit-listing` | `edit-listing/` | Edit a published listing |
| `/studio/teams` | `studio/teams/` | Teams and invitations |
| `/moderation` | [moderation/](app/moderation/page.tsx) | All the staff queues |
| `/login`, `/register`, `/verify`, `/recover`, `/reset` | same names | Account pages |
| `/settings`, `/notifications`, `/appeals`, `/collections` | same names | Your own things |
| `/creators/<handle>`, `/teams/<slug>` | `creators/`, `teams/` | Public profiles |
| `/threads/<id>` | `threads/` | One issue or discussion |
| `/announcements` | same name | News |
| `/about`, `/rules`, `/privacy`, `/guides`, `/ranking`, `/contact` | same names | Written pages. Keep `/privacy` true to what the code does |
| `/beta`, `/pages-connect` | same names | Beta password, Pages sign-in window |
| errors | `not-found.tsx`, `error.tsx` | Missing page and crash page |
| styling | [style.css](app/style.css) | The one stylesheet. Colors are variables at the top, dark first, then light |

### app/api/ (data and files)

| Route | Purpose |
| --- | --- |
| `actions/[action]` | Every change a signed-in user makes |
| `auth/[...all]` | Sign up, sign in, reset (Better Auth, with an extra rate limit) |
| `uploads/[id]` | Receives files |
| `downloads/[id]` | Counts and redirects to a download |
| `review-files/[id]` | Staff download of an unpublished ZIP |
| `packs/[id]` | Modpack JSON export |
| `media/[id]`, `release-icons/[id]`, `avatars/[handle]`, `listing-edits/[id]/icon` | Images |
| `releases/[id]/archive`, `releases/[id]/gallery-uploads` | The editor asks "is processing done?" |
| `suggest`, `collection-search`, `home-gallery` | Search suggestions, the collection picker, home page slideshow |
| `pages/[resource]`, `pages-authorize` | The GitHub Pages front end |
| `beta` | Checks the tester password (10 tries per 10 minutes) |
| `health` | "Is the app up, with every database migration applied?" |

### app/ui/ (shared pieces of the pages)

| File | Piece |
| --- | --- |
| [forms.tsx](app/ui/forms.tsx) | `ActionForm` and `ActionButton` (how pages call the write endpoint), sign-in forms, search box, theme button, lightbox |
| [draft.tsx](app/ui/draft.tsx) | The draft editor, ZIP and icon upload, Thunderstore import. The largest component |
| [visual-editor.tsx](app/ui/visual-editor.tsx), [appearance-editor.tsx](app/ui/appearance-editor.tsx) | Click-to-edit view and the color picker |
| [listing-editor.tsx](app/ui/listing-editor.tsx), [listing-changes.tsx](app/ui/listing-changes.tsx), [listing-preview.tsx](app/ui/listing-preview.tsx) | Editing, comparing and previewing listings |
| [release-view.tsx](app/ui/release-view.tsx), [release-display.tsx](app/ui/release-display.tsx) | How a release looks. Shared by the real page, previews and the Pages site. Markdown is shown with raw HTML and images stripped |
| [release-fields.tsx](app/ui/release-fields.tsx) | Map, compatibility and dependency inputs |
| [gallery-editor.tsx](app/ui/gallery-editor.tsx), [file-drop.tsx](app/ui/file-drop.tsx), [upload-transfer.ts](app/ui/upload-transfer.ts) | Screenshots and sending files |
| [browse.tsx](app/ui/browse.tsx), [browse-view.tsx](app/ui/browse-view.tsx) | Search results and filters |
| [home-view.tsx](app/ui/home-view.tsx), [home-gallery.tsx](app/ui/home-gallery.tsx) | Home page rows and slideshow |
| [present.tsx](app/ui/present.tsx) | Mod cards, headings, dates and file sizes |
| [overlays.tsx](app/ui/overlays.tsx) | Dialogs and dropdowns |
| [creator-page.tsx](app/ui/creator-page.tsx), [collections.tsx](app/ui/collections.tsx), [thread-list.tsx](app/ui/thread-list.tsx) | Profile pages, collection editor, thread lists |
| `report-form.tsx`, `announcement-banner.tsx`, `beta-form.tsx`, `avatar.tsx`, `dependency-icon.tsx` | Small single-purpose pieces |

### scripts/, scanner/, pages-site/

| File | Job |
| --- | --- |
| [scripts/worker.ts](scripts/worker.ts) | The four jobs (`inspectArchive`, `validate`, `publish`, `media`), the outbox relay, a heartbeat, and cleanup every 5 minutes |
| [scripts/migrate.ts](scripts/migrate.ts) | Applies database migrations |
| [scripts/operator.ts](scripts/operator.ts) | Your command line tools |
| [scripts/build-pages.mjs](scripts/build-pages.mjs) | Builds the GitHub Pages site into `dist/pages` |
| [scanner/scan.py](scanner/scan.py) | `/inspect`, `/zip` (virus scan), `/package` (builds downloads), `/image`, `/icon`, `/health` |
| `scanner/Dockerfile` | The scanner's container |
| [pages-site/main.tsx](pages-site/main.tsx) | The static front end |
| `pages-site/api.ts`, `navigation.tsx`, `session.ts` | Its server calls, links and sign-in |

Images and icons are not virus scanned. The scanner redraws them from the pixels into a new file, which drops hidden data such as photo location.

### deploy/windows/ (putting it online)

This uses the same programs as the local setup, hardened for the public.

| File | Job |
| --- | --- |
| [compose.yaml](deploy/windows/compose.yaml) | The public setup, with separate database logins for web, worker and migrations |
| [setup-db.sql](deploy/windows/setup-db.sql) | Creates those logins |
| [Caddyfile](deploy/windows/Caddyfile) | The front door: forwards requests, limits their size, allows only signed download links through to storage |
| [compose.cloudflare.yaml](deploy/windows/compose.cloudflare.yaml) | Adds the Cloudflare tunnel |
| [start.ps1](deploy/windows/start.ps1) | The menu: save settings, generate secrets, start, publish, make an admin, take offline, set the beta password |

There are two ways to get a public address: [Tailscale Funnel](deploy/windows/README.md) or [Cloudflare with your own domain](deploy/windows/cloudflare.md). Your secrets end up in `deploy/windows/public.env`.

### tests/ and .github/

| File | Checks |
| --- | --- |
| [tests/model.test.ts](tests/model.test.ts) | Pure logic: colors, versions, video links, the modpack solver, download names. No database needed |
| [tests/database.test.ts](tests/database.test.ts) | Listing edit review, artwork carrying over, filtering, permissions. Needs a throwaway database |
| [tests/e2e/platform.spec.ts](tests/e2e/platform.spec.ts) | A real browser: publish and download, account recovery, teams and appeals, large uploads, visual editor, scanner outage |
| `tests/e2e/pages.spec.ts` | The GitHub Pages front end |
| `tests/e2e/release-layout.ts`, `fixture_zip.py` | Layout checks, and makes harmless test ZIPs |
| [.github/workflows/verify.yaml](.github/workflows/verify.yaml) | Runs the checks and tests on pull requests and pushes to main |
| [.github/workflows/pages.yaml](.github/workflows/pages.yaml) | Publishes the Pages site, only when you start it by hand |

## 7. How the site protects itself

| Risk | Defense | Where |
| --- | --- | --- |
| Malicious upload | Separate quarantine, structure checks, virus scan, human review | `scan.py`, `worker.ts` |
| The scanner itself being attacked | No network, read-only disk, no extra privileges, memory and process limits | `compose.yaml` |
| File swapped after the scan | Storage keeps versions, and the code always asks for the exact version and fingerprint it checked | `storage.ts` |
| Another website acting as your user | Origin check on writes | `http.ts` |
| Script injection in descriptions | Raw HTML is never rendered, and video embeds are limited to YouTube and Vimeo | `release-display.tsx`, `next.config.ts` |
| SQL injection | Values are passed separately from the query text (`$1`, `$2`) | everywhere |
| Password guessing and spam | Rate limits stored in the database | `auth.ts`, `http.ts` |
| Self-approval | Staff can't review or verify their own team's work | `releases.ts`, `listing-edits.ts` |
| Quietly rewriting history | Audit records can't be changed or deleted | `002_audit_integrity.sql` |
| Two people editing at once | Revision numbers and row locks | `releases.ts` |

No scanner catches everything. A DLL written to misbehave may pass ClamAV, so the moderator's review is the real check.

## 8. Where to look when you want to change something

| To change | Go to |
| --- | --- |
| Colors, spacing, fonts | [app/style.css](app/style.css). Page color defaults are repeated in `lib/release-appearance.ts`, so change both |
| Header, footer, menu | `app/layout.tsx`, and `pages-site/main.tsx` for the Pages copy |
| Add a mod category | `categories` in `lib/model.ts`, plus a new migration, since the database also lists them |
| Add a listing field | `releaseData` in `lib/model.ts`, the editors (`draft.tsx`, `visual-editor.tsx`, `listing-editor.tsx`), `release-view.tsx`, `listing-fields.ts` |
| What's required to submit | `releaseGaps` in `lib/model.ts` |
| Upload and listing size limits | `lib/model.ts` and the public `Caddyfile`, plus `scanner/scan.py` for uploads |
| Search order | `lib/catalog.ts`, and update `app/ranking/page.tsx` |
| Add a button that changes data | A function in `lib/`, a branch in the actions route, an `ActionForm` or `ActionButton` on the page |
| Email wording | `lib/mail.ts` |
| The database | A new numbered file in `db/` |
| Site rules or privacy text | `app/rules/page.tsx`, `app/privacy/page.tsx` |
