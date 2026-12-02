---
title: "Phase 9: Downloads"
type: plan
status: in-progress
updated: 2026-12-01
related: [plan_202611_mvp.md, plan_202611_p04_studio_settings.md, plan_202611_p05_galleries_upload.md, plan_202611_p06_client_gallery.md, plan_202611_p07_proofing.md, plan_202611_p08_review_delivery.md, plan_202611_p10_expiry.md, plan_202611_p11_dashboard_analytics.md, ../../architecture.md, ../../recipes.md, ../../../AGENTS.md]
---

# Phase 9: Downloads

> **Approved by the owner on 2026-12-01: every open question as recommended.** Phase 7's D7.23 is
> folded in (what a visitor is asked is the gallery's `settings.identify`, replacing `askEmail`).
> *The cost question* decides where each request runs.

## Goal

A client downloads a photo, a set or the whole gallery from the client gallery, within the gallery's
download rules:

- **Who:** what the gallery asks (p07 D7.23: nothing, a name, an email, or either), before the first
  download. Every download belongs to a visitor (an unnamed one is *Guest N*).
- **What size:** web size or full resolution.
- **When:** always, or only after delivery.
- **A PIN:** "guests can browse; only the couple can download".

A single photo saves directly, or through the share sheet on phones ("Save to Photos"). A set or the
whole gallery becomes a ZIP built **in the client's browser** from short-lived presigned URLs. It
streams to disk where the browser allows it, and comes in parts elsewhere. Every download is recorded
for the studio (`download_events`, the per-photo counters) and for Phase 11.

**And it must fit the free plan:** no file passes through a Worker. Each request mints at most 40
presigned URLs. A ZIP of 800 photos costs 20 Worker requests and ≈ 100 rows written.

**Done when (M1):**

- **The rules** (`settings.downloads`, no migration) are set in New gallery's *Downloads* card, the
  manager's *Settings* tab, and a default in Settings → Galleries:
  - a mode: *Off*, *Web size*, *Full resolution*, or *After delivery*;
  - an optional 4-digit PIN (sealed, shown to the photographer in the sharing panel).
  - The client gallery shows download controls only where the rules allow them. **A selection gallery
    never returns an original**: in one, *Full resolution* is offered only as *After delivery*.
- **A single photo:**
  - From the lightbox and the grid tile's menu.
  - Asks the visitor's name first (Phase 7's identify dialog, D7.3; email required when the gallery
    asks), then the PIN if there is one.
  - Saves the file with its original filename (full) or `<name>-web.<ext>` (web).
  - On a phone with the Web Share API for files, *Save to Photos* opens the share sheet.
- **A set, or the whole gallery** (one folder per set):
  - Downloads as a ZIP built by `client-zip` in the browser, with a progress bar (`Progress`, p07
    D7.21) and *Cancel*.
  - Chrome and Edge on desktop write it straight to disk through `showSaveFilePicker`, with flat
    memory at any size.
  - Elsewhere it comes in parts of ≤ 500 MB (≤ 200 MB on phones): *Part 1 of 3* and so on.
- **The URLs:**
  - `POST /g/<slug>/download` is answered by `worker.ts`: the visitor's cookie, the rules, ≤ 40 photos,
    presigned GETs of 15 minutes. Originals come from the private bucket; web copies come from the
    media domain, or a presigned GET without one.
  - One `download_events` row per action (a single photo, or a whole ZIP across its requests).
  - A per-photo counter for single downloads.
- **The PIN** is checked by `POST /api/g/[slug]/downloads/pin`, with brute-force limits per IP and per
  gallery. It sets a 30-day cookie.
- **The studio side:**
  - The manager's *Downloads* tab lists who downloaded what, when and at which size, with Load more.
  - The purges delete download rows with the gallery and its photos.
- **Measured:** a download request costs ≤ 4 ms CPU median and ≤ 8 ms p95 with 40 presigned URLs
  (S9.2). A 2 GB ZIP streams in Chrome with flat memory (S9.3).
- `npm run ts-check` and `npm run test` green; `npm run preview` serves `/g/<slug>/download`.

**M2 (after Phase 7 M1):** *Download my favourites* (the visitor's favourites list, or a submitted
selection) as a ZIP; the tile menu's *Download* inside the Review screen.

**Out of scope:**

- An emailed ZIP link built in the background (J4, cut).
- Watermarking at download time.
- Cold storage.
- Download expiry: Phase 10 adds `expires_at` and closes downloads with the gallery (*For other
  plans*).
- Analytics screens: Phase 11 reads `download_events`.

## Scope

- **Feature IDs:** J1 (single download), J2 (ZIP per set and all), J3 (download rules: size, mode,
  after delivery), F4 (a name or an email before a download), F5 (PIN).
- **Depends on:** Phase 6 (the client app, `worker.ts`'s gallery handler, the access and `mv` cookies).
  The visitor identity of Phase 7's commits 1–2 (`visitors`, identify, the `mp_` cookie) is shared:
  **whichever phase is built first builds it**. Phase 9 does not need hearts, lists or submit.
- **Unblocks:** Phase 11 (download counts and lists), Phase 8's delivery (it opens *After delivery*
  galleries), Phase 10 (expiry closes downloads).
- **Mockups:**
  - `NewGallery.dc.html`: *Downloads*, with the size radio group (Off / Web size / Full resolution /
    After selection, renamed *After delivery*: open question 1) and *Protect downloads with a 4-digit PIN*.
  - `ClientGallery.dc.html`: the tile's *Download photo N* button and "download your favorites before
    then".
  - `ClientLightbox.dc.html` and `Mobile.dc.html`: *Download*.
  - `GalleryEditor.dc.html`: the *Downloads* tab, *Download PIN*, "Who viewed and downloaded", "Most
    downloaded".
  - `Settings.dc.html`: "Web download 2048 px".

## Starting point (verified 2026-11-26 against master `31d9edf`)

- **Media** (Phase 5):
  - Originals live only in `memoria-originals`; `blobUrls(config).readUrl(key, { bucket, downloadName,
    expiresInSeconds })` presigns a GET with `response-content-disposition` (≤ 1 day; dev routes in
    development).
  - Display copies and thumbnails sit in `memoria-media` behind the public media domain, under
    `…/<rev>/display.<ext>`.
  - `photos.original_bytes` exists "for Phase 9 ZIP progress"; `photos.filename` holds the
    photographer's filename.
  - M5 (designed, not built) adds `photos.original_rev`. `photoKeys` hides it.
- **CORS:** `r2-cors.json` and `r2-cors-originals.json` already allow `GET` and `HEAD` from the app's
  origins and expose `Content-Length` and `Content-Disposition`.
- **`blobUrls` is edge-safe in its imports.** It needs `aws4fetch`, `@repo/core/error`, `blobToken`,
  `media` and the port types: nothing the `edge-graph` guard bans. `worker.ts` can presign once its
  config carries the S3 part (S9.1 checks the bundle).
- **The client gallery** (Phase 6 M1 done, `79fe998`):
  - `worker.ts` answers `/g/*` and injects the view.
  - `ViewGallery` has `purpose`, but no download rules.
  - A `ViewPhoto` is `[id, w, h, color, rev, ext]`, with no filename.
  - Pages load per set through `useSetPages`.
  - The lightbox has a slot for "favourite, download and comment controls … Phases 7 and 9".
  - Cookies: `mg_` access (password galleries), `mv` visitor (signed, no D1 row).
- **Phase 7 (approved 2026-11-27; M1 and the notes on master `cf115d8`):** identify (D7.3, D7.23, Turnstile
  once), the `mp_` cookie (D7.4) and cookie-authenticated visitor writes (D7.5, in AGENTS.md),
  `requireVisitor`, `PATCH …/visitor` (asked again), the `visitors` table, `Progress` (D7.21),
  `GALLERY_DEPENDENT_DELETES` (D7.12), migration 0008. Phase 9's tables take the next free number.
- **Gallery defaults** (Phase 4): `delivery: 'public'` only; the comment "Phases 7, 9, 10 add proofing,
  downloads and expiry defaults here".
- **Packages:** `client-zip` is **not** installed. It is a new dependency and needs approval (open
  question 8).
- **Rate limits:** `rate_limits` with fixed windows and IPv6 /64 keys (Phase 6).

## The cost question

### What downloads cost

| Action | How often (one wedding client) | Host | Worker requests | Rows written (incl. indexes) | Rows read |
| --- | --- | --- | --- | --- | --- |
| identify (name, Turnstile) | 1 per device | Next (p07 D7.3) | 1 | ≈ 8 | ≈ 2 |
| PIN | 1 per device | Next | 1 | ≈ 2 (rate limits) | ≈ 2 |
| single photo | 0–50 | `worker.ts` | 1 each | ≈ 7 (event, counter, rate limit) | ≈ 3 |
| ZIP of a set (200 photos) | 1–5 | `worker.ts`, ≤ 40 a request | 5 | ≈ 3 per request + 3 | ≈ 45 per request |
| ZIP of all (800 photos) | 1–2 | `worker.ts` | 20 | ≈ 65 | ≈ 900 |

- **The bytes never touch a Worker.** The browser fetches R2 directly through presigned URLs: R2
  egress is free, and each GET is one Class B operation (10M a month free).
- **A busy client** costs ≈ 100 Worker requests and ≈ 500 rows written, a few tenths of a percent of
  the daily budget.
- **The per-photo counter is for single downloads only** (open question 5). Counting every ZIP member
  would write ≈ 4 rows per photo: ≈ 3,200 for one 800-photo ZIP, so about 30 full-gallery ZIPs would
  spend the day's 100k.

### Options for the URL request

| | Option | CPU per request (40 URLs) | Notes |
| --- | --- | --- | --- |
| A | a Next route (`/api/g/[slug]/download`) | est. 8–14 ms: Next's floor (≈ 6 ms median, 14 p95 on `/robots.txt`) plus signing | over 10 ms at p95: needs smaller batches, so more requests |
| B | **`worker.ts` answers `POST /g/<slug>/download`** | est. 2–5 ms: two cookie MACs, one D1 batch, 40 presignatures with the cached signing key (D5.25) | the same host rule as p07's `/proof` (D7.1): everything under `/g/` is `worker.ts`'s |

**Recommendation: B.** It is the frequent visitor request and needs no Turnstile, so it is edge-safe.
The rare writes stay Next routes: the PIN (it needs its own limits and a constant-time compare, and is
cheap anywhere) and identify (Phase 7's, it needs Turnstile).

### Measurement plan (gates)

| # | When | What | Pass |
| --- | --- | --- | --- |
| S9.1 | commit 3, local (`npm run preview`) | `worker.ts` bundles `blobUrls` (the `edge-graph` guard walks it); `POST /g/<slug>/download` answers 40 URLs in one D1 batch | the guard passes; the bundle grows ≤ 30 KB; one D1 call |
| S9.2 | after M1, production (the owner deploys) | the tail's `cpuTime` for `/g/*/download`, 40 originals per request, a 400-photo ZIP | median ≤ 4 ms, p95 ≤ 8 ms. Over → `DOWNLOAD_BATCH` 40 → 20 (twice the requests, still small) |
| S9.3 | commit 5, a browser | a 2 GB ZIP to disk in Chrome (`showSaveFilePicker`); parts in Firefox | Chrome's memory stays flat (DevTools Memory, ≤ 300 MB); Firefox's peak ≤ part size + 200 MB |

## Decisions

| # | Decision | Why |
| --- | --- | --- |
| D9.1 | **The rules are a gallery setting**, `settings.downloads` = `{ mode: 'off' \| 'web' \| 'full' \| 'after' }` (who is asked what: `settings.identify`, p07 D7.23), parsed by the import-free `parseGallerySettings` (an invalid field reads as its default). The defaults come from Settings → Galleries: `mode` `off` for selection galleries and `full` for sharing ones. The PIN is **not** in settings: it is a sealed column (D9.6). | No migration for the rules. The view is built from settings, so a secret must not live there. |
| D9.2 | **What a visitor may download is one pure function**, `downloadRights(gallery, { pinOk, now })` → `{ sizes: ('web' \| 'full')[], needPin, needIdentity }` (`needIdentity`: the visitor row lacks what `settings.identify` asks) (`lib/downloads/rights.ts`, import-free, table-tested). It is used by `worker.ts` (the view and the URL route), the Next PIN route and the manager's preview. The table is: **`off`** → none. **`web`** → web. **`full`** → web and full on a **sharing** gallery; web only on a selection gallery (the original is never served, index → Image quality). **`after`** → none on a selection gallery; web and full once the purpose is sharing (Phase 8's delivery switches it). A draft, a deleted gallery, an expired one (Phase 10) or a missing access cookie → none. | One rule in one place: the view never offers what the route refuses. "A selection gallery never returns an original" becomes a table row with a test. |
| D9.3 | **Web size is the display copy** the gallery already has. On a sharing gallery that is ≤ 2,048 px without a watermark; on a selection gallery it is the proof (≤ 1,600 px, with its watermark). It is fetched from the media domain (public delivery) or through a presigned GET of `memoria-media` (no media domain, or Phase 6 M2's protected delivery). No second derivative is made. | No new pipeline step and no new storage; the photographer chose that copy's size and watermark. Settings' "Web download 2048 px" is the sharing display size (Phase 4). |
| D9.4 | **Who you are: Phase 7's identity, reused** (D7.3 identify with Turnstile, the `mp_` cookie, D7.5). Identify's gallery condition widens from "proofing on" to **"proofing on, or `downloadRights` not empty"**. It still creates the two system lists, so a visitor who later hearts needs nothing more. What identify requires is `settings.identify` (p07 D7.23), and with `email` the dialog says why ("<studio> asked for your email to download"). **No email is sent to the visitor** (open question 4), so D3.15's caps do not apply. A visitor whose row lacks what the gallery now asks gets the same dialog again, prefilled (`PATCH /api/g/[slug]/visitor`, built in Phase 7). | One identity per gallery and browser; Turnstile once; no account. Index → Analytics: "a name or an email is asked before any download". |
| D9.5 | **`POST /g/<slug>/download` is answered by `worker.ts`** (B above). Body: `{ action: <uuid v4 from the browser>, kind: 'single' \| 'set' \| 'all' \| 'favourites', size: 'web' \| 'full', photoIds?: ≤ 40 ids, setId?, cursor? }`. Order, with every step before any write: same-origin → the `mp_` cookie (D7.4/D7.5; else 401 `VISITOR_REQUIRED`) → a per-visitor rate limit (120 requests an hour) → the gallery (published, not deleted, the `mg_` cookie for a password gallery) → `downloadRights` (else 403 `DOWNLOAD_NOT_ALLOWED`; `needPin` without a valid `mk_` cookie → 403 `PIN_REQUIRED`; `needIdentity` → 403 `IDENTITY_REQUIRED`, as Phase 7's submit) → the photos (ready, not hidden, in this gallery: by `photoIds`, or the next ≤ 40 of a set in its `sort_key` order through `ix_photos_set_order`, with a cursor) → one D1 batch (the rate-limit upsert, the event upsert, the counter upserts) → the URLs. Answer: `{ files: [{ photoId, name, bytes, url }], next: cursor \| null }`. | The browser never lists the photos itself (pages, hidden photos), and asks for URLs as its ZIP needs them, so none waits long. The `action` id makes one ZIP one event however many requests it takes. |
| D9.6 | **The PIN**: 4 digits, sealed like the gallery password (D5.11: `galleries.download_pin_sealed`, `download_pin_version`, `ALTER TABLE ADD COLUMN`). The photographer types it or presses *Generate* in New gallery or Settings, and sees it in the sharing panel. `POST /api/g/[slug]/downloads/pin` `{ pin }`: same-origin → `requireVisitor` → per-IP limit (5 wrong an hour) and **per-gallery limit (20 wrong a day, across all IPs)** → the gallery and `needPin` → unseal and a constant-time compare → set `mk_<12 hex>` = `v1.<visitorId>.<pinVersion>.<MAC>`, MAC = HMAC(download key, `download\|v1\|<galleryId>\|<visitorId>\|<pinVersion>`), with a **fifth HKDF info** `memoria:gallery-download:v1`, 30 days. A changed PIN bumps the version, so old cookies stop. | 10,000 combinations: at 20 wrong a day, guessing takes ≈ 250 days on average, and the per-gallery cap makes a botnet no faster. The photographer can always read it to the couple. The cookie avoids a D1 read on every URL request. |
| D9.7 | **One event per action, counters by upsert.** `download_events` (id = the browser's `action` uuid, gallery, visitor, kind, size, set, `photo_count`, `bytes`, created and updated times): each request upserts its row (`INSERT … ON CONFLICT (id) DO UPDATE SET photo_count = photo_count + ?, bytes = bytes + ?, updated_at = ? WHERE download_events.visitor_id = ? AND download_events.gallery_id = ?`). So a reused id from another visitor or gallery changes nothing. `photo_downloads` (photo, gallery, count, last_at) is upserted only for `kind = 'single'` (open question 5). Both are deleted with the gallery and the photo (p07's `GALLERY_DEPENDENT_DELETES` and `PHOTO_DEPENDENT_DELETES`). | Phase 11 needs who downloaded what and the most downloaded photos; one row per ZIP keeps an 800-photo ZIP at ≈ 65 rows written. |
| D9.8 | **The browser builds ZIPs with `client-zip`** (STORE, no compression: JPEG, PNG and WebP do not compress; ZIP64 above 4 GB, built in). The input is an async generator that asks `POST /g/<slug>/download` for the next ≤ 40 files and `fetch`es each URL in turn, at most 3 in flight. **Where:** with `showSaveFilePicker` (Chromium desktop), `downloadZip(files).body.pipeTo(writable)`, one file at any size, memory flat. Elsewhere, a `Blob` per part of ≤ 500 MB (≤ 200 MB when `navigator.maxTouchPoints > 0` on a narrow screen), saved through an object URL, and the next part starts when the first is saved. **Names:** `<Gallery title> - <Set>.zip` (`… - Part 2.zip`); inside, `<Set>/<filename>` for *all* and `<filename>` for one set; duplicates become `name (2).jpg`; path separators, control and bidi characters and Windows-reserved names are cleaned (`lib/downloads/zipNames.ts`, pure). | No server ZIP (J4 is cut; a Worker cannot stream gigabytes in 10 ms). `client-zip` is ≈ 3 KB with no dependencies, and Safari and Firefox lack the file picker. Parts keep memory bounded on phones. |
| D9.9 | **A single photo** is fetched as a `Blob` (the URL's `Content-Disposition` names it, but a cross-origin `<a download>` ignores names). Desktop saves through an object URL with the name from the answer. On a phone with `navigator.canShare({ files })`, the button turns into *Save to Photos*: the file is fetched first and the share sheet opens from a second tap, because the first tap's user activation expires during the fetch. | The share sheet is the only way into the camera roll on iOS; two taps beat a sheet that never opens. |
| D9.10 | **The view carries the rules, not the PIN.** `ViewGallery.downloads` = `{ sizes, pin: boolean }` (what is asked is `view.proofing`'s identify, already in the view) from `downloadRights` with `pinOk: false`; the client asks for the PIN only when `pin` is true. Filenames are not in the view: the URL answer brings them. | The client renders the right buttons without a request; nothing secret is cached at the edge. |
| D9.11 | **The studio side.** New gallery gets a *Downloads* card (the mode as a `Segmented` whose options follow the purpose, the PIN switch and field with *Generate*, *Ask visitors for their email*). Settings → Galleries gets the defaults. The manager's *Settings* tab gets the same card (a PIN change asks for a code first, as the gallery password does, and bumps the version). The sharing panel shows the PIN. A *Downloads* tab lists events newest first (name, email, kind, size, count, when; `GET /api/admin/galleries/[id]/downloads?cursor=`, 50 a page through `ix_download_events_gallery`). | The mockup's places; the photographer can answer "did they get the files?" without Phase 11. |

## Data (migration: the next free number, assigned by lane A at build time; 0008 is reserved for Phase 7)

```sql
ALTER TABLE galleries ADD COLUMN download_pin_sealed TEXT;          -- D9.6; NULL = no PIN
ALTER TABLE galleries ADD COLUMN download_pin_version INTEGER NOT NULL DEFAULT 0;

CREATE TABLE download_events (
  id           TEXT NOT NULL,                        -- the browser's action id (uuid v4)
  gallery_id   TEXT NOT NULL,
  visitor_id   TEXT NOT NULL,
  kind         TEXT NOT NULL,                        -- single | set | all | favourites
  size         TEXT NOT NULL,                        -- web | full
  set_id       TEXT,                                 -- kind = set
  photo_count  INTEGER NOT NULL DEFAULT 0,
  bytes        INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  CONSTRAINT pk_download_events PRIMARY KEY (id),
  CONSTRAINT fk_download_events_visitor FOREIGN KEY (visitor_id, gallery_id) REFERENCES visitors (id, gallery_id),
  CONSTRAINT ck_download_events_kind CHECK (kind IN ('single', 'set', 'all', 'favourites')),
  CONSTRAINT ck_download_events_size CHECK (size IN ('web', 'full')),
  CONSTRAINT ck_download_events_counts CHECK (photo_count >= 0 AND bytes >= 0)
);
CREATE INDEX ix_download_events_gallery ON download_events (gallery_id, created_at);
CREATE INDEX ix_download_events_visitor ON download_events (visitor_id);

CREATE TABLE photo_downloads (
  photo_id     TEXT NOT NULL,
  gallery_id   TEXT NOT NULL,
  count        INTEGER NOT NULL DEFAULT 0,
  last_at      TEXT NOT NULL,
  CONSTRAINT pk_photo_downloads PRIMARY KEY (photo_id),
  CONSTRAINT fk_photo_downloads_photo FOREIGN KEY (photo_id) REFERENCES photos (id),
  CONSTRAINT ck_photo_downloads_count CHECK (count >= 0)
);
CREATE INDEX ix_photo_downloads_gallery ON photo_downloads (gallery_id, count);
```

- **Forward-only and safe for the running code:** two nullable/defaulted columns, two new tables.
  `visitors` (Phase 7's migration) must exist first: if Phase 9 is built first, it ships the identity
  foundation (*Scope*), and the migration order follows.
- **Query modules:**
  - `lib/db/queries/download_events/`: `public.ts` with the upsert builder for `worker.ts`; `list.ts`
    for the tab (cursor = `created_at|id`).
  - `lib/db/queries/photo_downloads/`: `public.ts` with the upsert builder.
  - The galleries module gains `setDownloadPinStatement` (seals, bumps the version, adds an audit
    `update { event: 'download-pin' }` with no PIN).
- **The purges:**
  - `PHOTO_DEPENDENT_DELETES` gains `photo_downloads` by photo.
  - p07's `GALLERY_DEPENDENT_DELETES` gains `download_events` and then `photo_downloads` by gallery,
    before `visitors`.
  - If Phase 9 ships before Phase 7, it adds `GALLERY_DEPENDENT_DELETES` itself, as p07 D7.12
    describes it.
- **Rows by IP:** none. Phase 11 decides what it keeps of the IP (index → Analytics), on the visitor,
  not on each event.

## Design

### Request flow

```
client gallery (Phase 6 view; downloads = { sizes, pin })
  ├─ first download → identify (p07 D7.3, Next, Turnstile) → mp_ cookie
  ├─ needIdentity → identify again, prefilled (PATCH …/visitor)
  ├─ pin → POST /api/g/[slug]/downloads/pin (Next) → mk_ cookie
  └─ POST /g/<slug>/download (worker.ts) ⇄ ≤ 40 presigned URLs per call
        → fetch each URL from R2 (CORS) → save, share sheet, or client-zip
```

### Modules

```
apps/web/src/lib/downloads/rights.ts          downloadRights (D9.2): pure, import-free, table-tested
apps/web/src/lib/downloads/zipNames.ts        entry and archive names (D9.8): pure
apps/web/src/lib/downloads/parts.ts           part planning by original_bytes (≤ 500 / 200 MB): pure
apps/web/src/lib/downloads/pin.ts             server-only: seal, open, generate (D5.11's helpers)
apps/web/src/lib/edge/gallery/download.ts     worker.ts's POST /g/<slug>/download (D9.5): edge-safe
apps/web/src/lib/edge/gallery/access.ts       + the download key (fifth HKDF info), mint/verify mk_
apps/web/src/lib/edge/gallery/config.ts       + the S3 part of the config for blobUrls (S9.1)
apps/web/src/lib/edge/routes.ts               routes POST /g/<slug>/download (today GET/HEAD only)
apps/web/src/app/api/g/[slug]/downloads/pin/route.ts
apps/web/src/app/api/admin/galleries/[id]/downloads/route.ts          GET: the tab's list
apps/web/src/app/api/admin/galleries/[id]/download-pin/route.ts       PUT { pin } | DELETE
apps/web/src/components/gallery/downloads/    DownloadButton, DownloadMenu (size), PinDialog,
                                              ZipPanel (progress, parts, cancel), useDownloads (store)
apps/web/src/components/admin/galleries/DownloadsCard.tsx, DownloadsTab.tsx
```

- `lib/edge/**` stays edge-safe: `blobUrls` and the query modules' `public.ts` only (the `edge-graph`
  guard).
- `lib/downloads/rights.ts` is imported by the edge, Next and the browser alike, so it imports nothing.

### The client

- **Where the controls are:**
  - The lightbox gets a *Download* button in its slot (Phase 6), with a size menu when both sizes are
    allowed.
  - The grid tile's menu gets *Download*.
  - The gallery header gets *Download all*, and each set's header gets *Download set*.
- **One `DownloadStore` outside React** (`useSyncExternalStore`, like p07's `ProofingStore`) runs at
  most one ZIP at a time. A second request queues behind it ("Waiting for the current download").
- **Leaving the page:**
  - Leaving during a ZIP asks first (`beforeunload`).
  - A streamed ZIP that is interrupted leaves a partial file. Chrome's picker writes to a `.crswap`
    file and keeps it only when the stream closes. Parts already saved stay saved.
- **Errors:** a 403 or 401 brings up the right dialog (identify, email, PIN) and then retries once. A
  network error retries that file twice, then the ZIP stops with "N photos could not be downloaded",
  and *Retry* continues from that file.
- **Mobile:** single photos use the share sheet (D9.9). ZIPs come in 200 MB parts, and *Download set*
  says how many parts there will be before it starts (from `original_bytes`, D9.8).

### The studio side

- **New gallery:** the *Downloads* card follows the purpose.
  - Selection: *Off* (default), *Web size* ("Watermarked previews, 1600 px"), *After delivery* ("Full
    resolution once you deliver the edits").
  - Sharing: *Off*, *Web size*, *Full resolution* (default).
  - Then *Protect downloads with a 4-digit PIN*. (Who is asked what is Phase 7's *Ask visitors who they are*.)
- **Settings → Galleries:** the default mode per purpose.
- **The manager's Settings tab** has the same card. The PIN is shown, with *Change* and *Remove* (a
  code first, as for the password).
- **The sharing panel:** "Download PIN: 4721" under the link.
- **The Downloads tab:**
  - A table at desktop width, a list at 360 px. *Load more*.
  - Empty state: "No downloads yet".
  - Per photo in the grid: the single-download count as a small badge (open question 5), next to
    Phase 7's hearts.

### Errors and limits

| Case | Answer |
| --- | --- |
| no `mp_` cookie, or a bad MAC | 401 `NOT_IDENTIFIED`, as Phase 7 (the client opens identify) |
| the visitor row lacks what `settings.identify` asks | 403 `IDENTITY_REQUIRED` |
| a PIN gallery without a valid `mk_` | 403 `PIN_REQUIRED` |
| a wrong PIN | 400 `PIN_WRONG`; 429 `PIN_LOCKED` after 5 an hour per IP or 20 a day per gallery ("Ask <studio> for the PIN") |
| a mode or purpose that forbids it, a draft, an expired gallery | 403 `DOWNLOAD_NOT_ALLOWED` |
| a password gallery without `mg_` | 401 `GALLERY_LOCKED` (as Phase 6) |
| more than 40 ids, unknown fields, a bad cursor | 400 |
| a hidden, deleted, uploading or foreign photo | left out of `files`, not an error |
| 120 requests an hour per visitor; 600 an hour per IP | 429 with `Retry-After` |

## Waits on Phase 7

- **If the owner approves p07's D7.5** (cookie-authenticated visitor writes): as designed. Turnstile
  runs once at identify; `POST /g/<slug>/download` and the PIN route trust the `mp_` cookie. The guard
  `visitor-routes-require-visitor` covers `downloads/pin`.
- **If D7.5 is refused** (Turnstile before every visitor write), Phase 9 changes in three places:
  1. **Each download action starts with a Turnstile token.** `POST /api/g/[slug]/downloads/start`
     `{ action, kind, size, setId?, turnstileToken }` is a Next route in the public-write order. It
     mints a **download grant**: an HMAC over (gallery, visitor, action, size, expiry 30 min) with the
     download key.
  2. `POST /g/<slug>/download` accepts the grant instead of trusting the cookie alone.
  3. The PIN route takes a Turnstile token too.

  It costs one extra Next request per ZIP or photo and a Turnstile widget per click. Nothing else
  changes: the events, the rights and the ZIP stay the same.
- **Not waiting either way:** the rules, the PIN storage, `downloadRights`, the ZIP, the studio side.
  Commits 1, 2 and 5 can be built before the answer.
- **The identity foundation** (`visitors`, identify, `mp_`, `requireVisitor`, `Progress`) is p07's
  commits 1–3. If Phase 9 is built first, it takes them over as its commit 0, unchanged except for
  D9.4's widened condition.

## Workstreams

### A. Rules and storage (M1)

- **T9.1** `settings.downloads` and its parser; `downloadRights` (D9.1, D9.2); the PIN columns,
  sealing and the admin route (D9.6); the migration, the query modules, the purges (D9.7); the gallery
  defaults (Phase 4's slot). The New gallery and Settings cards (D9.11).

### B. The URL route (M1)

- **T9.2** `worker.ts`'s `POST /g/<slug>/download` (D9.5), the S3 config at the edge, the `mk_`
  cookie, the PIN route, rate limits, events and counters. S9.1.

### C. Single downloads (M1)

- **T9.3** The client's download buttons and menu, identify reuse (D9.4), the PIN dialog, saving and
  the share sheet (D9.9), the view's rules (D9.10).

### D. ZIPs (M1)

- **T9.4** `client-zip` (once approved), the streamed and parted ZIPs (D9.8), names, progress, cancel,
  retry, *Download set* and *Download all*. S9.3.

### E. The studio's view (M1) and favourites (M2)

- **T9.5** The *Downloads* tab and the single-download badge (D9.11).
- **T9.6** (M2, after Phase 7 M1) *Download my favourites* and the submitted selection: `kind:
  'favourites'`, the photos read from the visitor's favourites list (p07's tables).

### F. Docs (each in its commit)

- AGENTS.md → Media rules, presigned GETs: "downloads only" now includes `worker.ts`'s download route,
  which mints them **after** `downloadRights` (lane A's file: the proposed wording goes with commit 3).
- AGENTS.md → Edge-safe code: `worker.ts` also answers `POST /g/<slug>/download`.
- architecture.md → Downloads.
- recipes.md: none new.

## Tests

| File | What |
| --- | --- |
| `lib/downloads/rights.test.ts` | the whole table (D9.2): every mode × purpose × draft/deleted/expired × PIN ok or not × email; **a selection gallery never yields `full`**, in any mode |
| `lib/downloads/zipNames.test.ts` | set folders; duplicates `(2)`, `(3)`; `/`, `\`, `..`, control and bidi characters, `CON`, `nul.txt`, trailing dots and spaces; 255-byte UTF-8 limit; the archive name with parts |
| `lib/downloads/parts.test.ts` | parts by `original_bytes` at 500 and 200 MB; a single file larger than a part gets a part of its own |
| `lib/edge/gallery/download.test.ts` (D1 + workerd, like Phase 6's handler tests) | the order (no write before every check); 401/403 codes per case; ≤ 40; hidden, deleted and foreign photos left out; set paging by `sort_key` with a cursor; the URL's bucket (originals only for `full` on sharing); `Content-Disposition` with the filename; one event per action across three requests; a reused action id of another visitor changes nothing; the counter only for `single`; one D1 batch |
| `app/api/g/[slug]/downloads/pin/route.test.ts` | the order; a wrong PIN; the per-IP and per-gallery limits (`atFixedTime`); a changed PIN ends old `mk_` cookies; constant-time compare (the helper used); no PIN in logs or audit |
| `app/api/admin/galleries/[id]/download-pin/route.test.ts` and `…/downloads/route.test.ts` | admin pattern; seal and version; the list's paging and order |
| `lib/edge/gallery/access.test.ts` | `mk_` mint and verify; a `mk_` of another gallery, visitor or PIN version fails; the download key differs from the other four |
| `purge` tests | a purged gallery takes its events and counters; a purged photo its counter |
| components | the card per purpose; the PIN dialog; the size menu; the ZIP panel (progress, parts, cancel, retry); the tab at 360 px; the buttons hidden when `sizes` is empty |
| guards | `edge-graph` walks `download.ts` and `blobUrls`; `visitor-routes-require-visitor` (p07) covers `downloads/pin` |

## Risks and edge cases

- **A URL outlives its check:** a presigned URL is valid for 15 minutes even if the photographer turns
  downloads off meanwhile. This is accepted: the URLs are minted in batches as the ZIP needs them, so
  at most 40 are outstanding.
- **A photo is replaced (M5) during a ZIP:** the URL points at the old original until it is retired an
  hour later (p05 D5.27). The ZIP gets the version that was current when its batch was asked for.
- **A huge single file on a phone** (a 100 MB PNG): the share sheet holds it in memory. The 100 MB
  upload cap bounds it.
- **Safari and its downloads folder:** parts arrive as separate files. The panel says "Part 2 of 3
  saved" so the client knows to wait.
- **Duplicate filenames across sets** in *Download all*: the set folders separate them. Within a set,
  `(2)`.
- **A visitor deletes their identity** (*Not you?*, p07): their events keep the visitor id until the
  gallery is purged. Phase 11 decides retention.
- **Draft galleries** have no visitors (p07 D7.3), so a preview link cannot download. That is
  intended: the photographer downloads from the manager (Phase 11, or never).

## Verification

1. **Rules:** each mode on a selection and a sharing gallery shows the right buttons. A selection
   gallery in *Full resolution*/*After delivery* never shows *Original* until Phase 8's switch (or a
   manual purpose change) makes it sharing. A forged `size: 'full'` request answers 403.
2. **A single photo:** saved in Chrome and Firefox with the original filename and the exact bytes
   (hash). On an iPhone (the owner), *Save to Photos* puts it in the camera roll.
3. **PIN:** a wrong PIN 5 times locks the IP. A second browser after 20 wrong in total is locked too.
   The right PIN opens downloads for 30 days. Changing the PIN closes them.
4. **ZIPs:** a 600-photo gallery as *Download all*. Chrome streams one file and Firefox gets parts.
   Unzipped, the files are the originals (hashes) in set folders. The panel's progress and *Cancel*
   work. A reload during a ZIP asks first.
5. **Studio:** the *Downloads* tab shows one row per action, with the right counts. The badge counts
   singles.
6. **Cost:** S9.1 locally; S9.2 from the tail once deployed; D1's rows written after Verification 4
   match the table (≈ 65 for 800 photos).

## Commits

| # | Commit | Tasks | Extra gate |
| --- | --- | --- | --- |
| 0 | (only if Phase 7 is not built yet) p07 commits 1–3's identity foundation, unchanged except D9.4 | — | p07's S7.1 part for identify |
| 1 | `feat(downloads): download rules, the PIN and download events` | T9.1 | `db:migrate:local`; the rights table |
| 2 | `feat(downloads): the Downloads tab` | T9.5 | — |
| 3 | `feat(downloads): download URLs from worker.ts` | T9.2 | S9.1; AGENTS.md wording to lane A |
| 4 | `feat(downloads): single downloads and the share sheet` | T9.3 | Verification 2 (Chrome, Firefox) |
| 5 | `feat(downloads): browser ZIPs` | T9.4 | S9.3; Verification 4; `client-zip` approved |
| 6 | `docs: Phase 9 M1 done` | docs | Verification 1–5; S9.2 once deployed |
| 7 | `feat(downloads): download my favourites` (M2) | T9.6 | after Phase 7 M1 |

**M1** = commits 0–6 (downloads usable); **M2** = commit 7. Commits 1, 2 and 5's pure parts do not
wait on p07's D7.5; 3 and 4 do (*Waits on Phase 7*).

## Built notes

**Commit 1, server half (T9.1), lane A, 2026-12-01.**
- Migration `0009_downloads.sql` as planned. `photo_downloads` references the photo AND its gallery (`fk_photo_downloads_photo` on `(photo_id, gallery_id)`, like Phase 7's tables).
- `settings.downloads` = `{ mode }`, where `mode: null` (the default) means by purpose (`downloadMode`): selection → off, sharing → full. Existing galleries need no backfill.
- `lib/downloads/rights.ts` (`downloadRights`, `allowedSizes`) imports nothing. Its context is `{ accessOk, pinOk, identityOk? }`; the caller computes `identityOk` (Phase 7's `identityComplete`), because this module cannot import the email parser. With nothing to download, nothing is asked.
- The PIN:
  - `lib/downloads/pin.ts` (seal/open with additional data `gallery.<id>.download-pin`, so a sealed password never opens as a PIN; `parsePin`, `generatePin` with no modulo bias, `sameSecret`);
  - `lib/downloads/downloadPin.ts` (reveal, set, remove; audited without the PIN);
  - `GET/PUT/DELETE /api/admin/galleries/[id]/download-pin`;
  - `GalleryRow` gains `download_pin_version` and a boolean `has_download_pin`. The sealed value is read only by `getDownloadPinSealed`.
  - No code is asked for a change: the gallery password's change asks none either.
- Purges: `photo_downloads` by photo (`PHOTO_DEPENDENT_DELETES`, while purgeable), and `download_events` by gallery before the visitors (`GALLERY_DEPENDENT_DELETES`).
- **Not yet built:**
  - the edge upserts (`public.ts` of both modules, lane B's commit 3) and the tab's list (commit 2);
  - **the studio cards**: New gallery's and the manager's *Downloads* card, the defaults in Settings → Galleries, and the PIN in the sharing panel (D9.11). Until then every gallery downloads by purpose, with no PIN.
- Deviation agreed with lane B: a missing or bad `mp_` cookie is 401 `NOT_IDENTIFIED`, the code Phase 7 already uses, not `VISITOR_REQUIRED`.

**Commit 3 (T9.2), lane B, 2026-12-01.**
- **`POST /g/<slug>/download`** (`lib/edge/gallery/download.ts`, routed in `routes.ts`; the development host is `app/g/[slug]/download/route.ts`). The order is D9.5's, and nothing is written before every check:
  - same-origin → an `mp_` cookie at all (no D1) → the body (≤ 4 KB, 400, no D1);
  - **round trip 1**, a read batch: the gallery by slug, the candidate visitors (as the page state does), and for `all` the set ids;
  - the MAC and the visitor row (401 `NOT_IDENTIFIED`) → `mg_` (401 `GALLERY_LOCKED`) → `downloadRights` with `identityOk` from `identityComplete` → the media config (503 `MEDIA_NOT_CONFIGURED`);
  - **round trip 2**, one batch: the per-visitor (120/h) and per-IP (600/h) hits, the page, the event upsert, and for `single` the counter.
  - **The writes are guarded in SQL:** they run only `WHERE` both limits hold (`withinRateLimits`, counting the hits earlier in the batch) and embed the page's own SELECT. So the event's counts are exactly what is answered, an empty page writes no event, and a limited request writes only its hits.
- **S9.1:**
  - The `edge-graph` guard walks `download.ts`, `blobUrls`, `mediaConfig`, `rights.ts` and the upserts, and finds no violation.
  - Each request makes two D1 calls (the test counts them) rather than D9.5's one. The MAC binds the full gallery id (p07's forced order), so the gallery must be read before anything is counted.
  - **The bundle size, 2026-12-02 (lane A): over the bound.** measured by bundling `worker.ts` alone with esbuild (OpenNext external, unminified, like wrangler's output) at the commit and at its parent: the edge code grew
    **39,180 bytes** (94,294 → 133,474; 10 KB gzipped) against ≤ 30 KB. `aws4fetch` (the presigning) is 9.2 KB;
    the rest is our own: `download.ts` 8.7 KB, `blobUrls` 4.4 KB, `downloadRequest.ts` 4.3 KB, the media config
    and the builders. Without `aws4fetch` it would be 30 KB. `npm run build:worker` passes; the whole Worker is
    8,991.83 KiB (1,890.85 KiB gzipped). **The owner accepted the overrun (2026-12-02)**: presigning needs the
    signer, and the edge path stays about 140 KB of a 9 MB Worker.
- **The answer:** `{ data: { files: [{ photoId, setId, name, bytes, url }], next } }`.
  - **`setId` is added** (lane C's set folders in *Download all*).
  - **`name`** is built by the server (`downloadFileName`): the filename for full size, `<stem>-web.<ext>` for web size. Path, control and bidi characters are removed.
  - **`bytes`** is `original_bytes` for full size, and null for web size (a web copy's size is not stored; its event adds 0 bytes).
  - **Error codes:** 403 `DOWNLOAD_NOT_ALLOWED` (the size is not offered), then 403 `IDENTITY_REQUIRED`, then 403 `PIN_REQUIRED`, so the client asks for the name before the PIN. Also 429 `RATE_LIMITED` with `Retry-After`.
- **Paging:**
  - The cursor is base64url of `<set id>|<last sort_key>`. A page never spans two sets: `all` walks the sets in position order, and a page at a set's end may be short or empty.
  - A cursor naming a set that is gone answers 400 ("start again"); another gallery's set yields nothing.
  - `kind: 'favourites'` answered 400 until T9.6 (M2; built in commit 7).
- **URLs** (15 min): full size presigns `originals` with `Content-Disposition`. Web size uses the public media URL for a public gallery with a media domain, otherwise a presigned GET of the bucket its delivery names (D6.21).
- **The edge's media config:**
  - **`packages/platform/mediaConfig.ts`** (`parseMediaConfig`) is import-free and now shared by `parseConfig` and `edgeGalleryConfig`. `EdgeGalleryConfig` gains optional `media` and `hashSalt`.
  - `blobUrls` takes `Pick<Config, 'media' | 'isDevelopment'>`.
  - The per-IP key is the new import-free `lib/security/ipHash.ts`, which `ipKey` now calls too, so both hosts key IPs the same way.
- **The PIN route** `POST /api/g/[slug]/downloads/pin` (`lib/downloads/pinAttempt.ts`):
  - `requireVisitor(req, slug, 'pin', 'downloads')`, with a new `pin` visitor rule of 30 an hour → the PIN's shape (400, not counted) → the lockout.
  - **The lockout:** `isOverLimit` on 5 wrong an hour per IP and 20 wrong a day per gallery. It is checked, not counted, so even the right PIN gets 429 `PIN_LOCKED`.
  - Then the sealed PIN is opened and compared with `sameSecret`. A wrong PIN is counted on both rules and answers 400 `PIN_WRONG`. The right one sets `mk_` for 30 days. A gallery without a PIN answers 409 `PIN_NOT_SET`. The PIN is never logged (tested).
- **`mk_`** in `access.ts`: a fifth HKDF info, `memoria:gallery-download:v1`.
  - **Deviation:** the value carries an expiry, `v1.<visitor>.<pin version>.<expiry>.<MAC>`, inside the MAC. D9.6's form had none, which would have made a copied cookie valid until the next PIN change.
- **D9.4's server part (identify widened):**
  - `lib/proofing/gate.ts` (`visitorFeatures`, `featureOpen`): identify (POST and PATCH) accepts a gallery with hearts OR downloads open.
  - `requireVisitor` gains a `feature` argument ('proofing' by default, so Phase 7's routes are unchanged).
  - Without this, a sharing gallery (no hearts by default) could not mint an `mp_`, so it could not download.
- The edge gallery row (`galleries/public.ts`) gains `download_pin_version` and `has_download_pin`. The sealed value is never selected (tested).
- **Tests:** `download.test.ts` (D1, 23), `downloadRequest.test.ts` (46), the PIN route (7), `access.test.ts` (`mk_`), `gate.test.ts`, the identify route (D9.4 cases), `routes.test.ts`, and the dev host.

**Commit 1, studio half (T9.1, D9.11), lane C, 2026-12-01.**
- **Defaults:** `GalleryDefaults.downloads` = `{ selection, sharing }`, each from its purpose's three modes (`DOWNLOAD_MODES_BY_PURPOSE`: selection off/web/after, sharing off/web/full). The defaults are selection off and sharing full.
- **Create:** `parseGalleryInput` takes `downloads: { mode }` and `downloadPin`.
  - An untouched mode (`null`) stores the studio's default for the purpose, or `null` when that default is the built-in one (`newGalleryDownloadMode`). So a gallery left by purpose still follows Phase 8's switch to sharing.
  - The PIN is sealed under the new id and set in the create batch (version 1). The create audit says `downloadPin: true`, never the PIN.
- **Patch:** `parseGalleryPatch` takes `downloads: { mode | null }` and merges it like proofing. The PIN keeps its own route.
- **What visitors are asked** (D7.23 for both features) left `ProofingFields`:
  - it is `IdentifyField` in its own *Visitors* card, in New gallery and in the manager (`IdentifySettingsCard`, PATCH `{ identify }`);
  - it is shown while proofing is on or the mode in force is not off.
- **New gallery** gets a *Downloads* card: the purpose's three modes (a pick the new purpose does not offer reads as the default again) and the PIN switch with *Generate*. The draft keeps the mode and the switch, never the PIN.
- **The manager's Settings tab** gets `DownloadsSettingsCard`: the mode with Save. The PIN is shown, with *Change* and *Remove*, or a switch that starts one. The PIN controls are hidden while downloads are off unless a PIN is set.
- **Elsewhere:**
  - Settings → Galleries gets one `Segmented` per purpose;
  - the sharing panel shows "Download PIN: 4721" with Copy under the link when one is set.

**Commit 2 (T9.5), lane C, 2026-12-01.**
- **The read:** `download_events/list.ts`, `listGalleryDownloadEvents`.
  - Newest first through `ix_download_events_gallery`. The cursor is `created_at|id` (ties by id). It fetches the page plus one row, which says there is more.
  - It joins the visitor (name, email, *Guest N*: the visitors module's `GUEST_NO` is exported for it) and the set's name. A deleted set reads as null ("A set since deleted").
- **The route** is `GET /api/admin/galleries/[id]/downloads?cursor=`, answering `{ data: events, next }`. Its domain side, `lib/downloads/admin.ts`, labels each event `visitorLabel` and shows the email under a name.
- **The badge:** `photo_downloads/read.ts` `listPageDownloadCounts`, bounded by the page's sort keys like the heart badge, adds `downloads` to `ManagerPhoto`. The grid shows "⤓ n" at the tile's bottom right. ZIPs are counted per action, not per photo (open question 5).
- **The tab:** the manager's third tab, *Downloads* (`DownloadsTab`), read each time it opens.
  - A table from `sm` up (Who, What, Size, Photos, When) and a list on a phone.
  - 50 a page with *Load more*, and "No downloads yet" when empty.
  - Bytes are shown for full size only: a web copy's size is not stored.

**Commit 4 (T9.3), lane B, 2026-12-01.**
- **The view's rules** (D9.10): `view.downloads` = `{ sizes, pin, identify, turnstileSiteKey }`, from `downloadRights`, or null when nothing can be downloaded.
  - **Deviation 1:** `identify` and the Turnstile key ride here too, because `view.proofing` is null on a gallery without hearts.
  - **Deviation 2:** `pin` is true only when THIS visitor's `mk_` is not valid. The handler checks it with `me`, and the view is never cached, so a returning visitor isn't asked again.
- **One identity for hearts and downloads** (D9.4, `components/gallery/visitor/`):
  - an `IdentityPort` interface, which `ProofingStore` now implements (`askIdentity`, `identifyMode`, `turnstileSiteKey`);
  - `VisitorIdentityStore`, the port of a downloads-only gallery;
  - `IdentifyDialog` reads the port from a context, with a `purpose` that words it for downloads ("Who is downloading?"; with `email`, "<studio> asked for your email to download").
- **`DownloadStore`** (`components/gallery/downloads/store.ts`), outside React:
  - **Single photos:** the dialogs the view says are needed (identify, then the PIN), then one URL (lane C's `requestPage`), then the file fetched as a `Blob` and saved through an object URL.
  - **A phone that can share files:** *Save to Photos* on a second tap (D9.9).
  - **A refusal the visitor can answer** (`NOT_IDENTIFIED`, `IDENTITY_REQUIRED`, `PIN_REQUIRED`) opens the dialog and retries once. `GALLERY_LOCKED` and a gallery that is gone reload the page.
  - **ZIPs** run in the ZIP panel's runner, `registerZipRunner({ prepare, run })`, agreed with lane C:
    - **One at a time:** at most one runs, and the rest queue.
    - **In the click:** `startZip`, `continueZip` and `retryZip` call `prepare` synchronously, because Chromium's save picker needs the click.
    - **Dialogs:** they come before the first `prepare`. A dialog a run needs pauses it, and *Continue download* resumes it from the runner's opaque `resume`.
- **The buttons:**
  - *Download* on each tile, beside the heart; the default size is the original when allowed.
  - *Download* in the lightbox header, with a size menu (*Original*, *Web size*) when both are allowed.
  - *Download all* in the header and *Download set* above a set's grid, shown once a ZIP runner is registered (lane C's panel).
  - Also `PinDialog` (four digits; the route's messages) and `DownloadStatus` (messages, *Save to Photos*). `beforeunload` asks while a ZIP runs.
- **Deviation 3:** no "tile menu". A tile has a *Download* icon button beside the heart, because the tile is one button and a menu inside it is not possible.
- **Tests:** `store.test.ts` (16, the runner contract included), `VisitorIdentityStore.test.ts` (3), `downloads.test.tsx` (9, through `GalleryApp`), `askIdentity` in the proofing store test, `view.test.ts` and `handlerState.test.ts` (the PIN state per visitor).
- **Verification 2, locally** (`next dev`, development blob routes; Chromium 157 and Firefox 161 headless; 2026-12-01, two seeded sharing galleries, one with a PIN and `identify: email`):
  - **Bytes and names:** every saved original is byte-identical to the uploaded file (SHA-256 of the files on disk), including `Café été 03.jpg`. Web size saves the display copy as `Café été 03-web.webp`.
  - **The flows:** the first download asks "Who is downloading?" (with `email`: "<studio> asked for your email to download"). Then the PIN: digits only; a wrong PIN shows the route's message; the right one downloads. After a reload the view says `pin: false` and nothing is asked.
  - **The size menu** offers *Original* and *Web size*. Download all/set stay hidden until a ZIP runner registers.
  - **360 px, touch** (Chromium): the tile button's hit area is 44 px, the lightbox header fits, nothing scrolls sideways, and *Save to Photos* hands the share sheet the file (name, type, size).
  - **Found and fixed (follow-up commit):** Escape with the size menu open also closed the lightbox. The menu now takes the key first and refuses the dialog's `cancel`. Fixed in both browsers, with a component test that fails without the fix.
  - **Left to the owner:** the iPhone's real share sheet (*Save to Photos* into the camera roll).

**Commit 5 (T9.4), lane C, 2026-12-01.** The pure parts went first (`1da5962`); this commit adds the ZIP panel and runner.
- **The pure modules** in `lib/downloads/`:
  - `parts.ts`: stream or parts, parts of 500 MB or 200 MB, `planParts`. A web copy's unknown size is planned at 2 MB.
  - `zipNames.ts`: cleaned segments, set folders, `(2)` repeats compared case-insensitively, `<Gallery> - <Set>[ - Part N].zip`.
  - `urlQueue.ts`: paging by cursor or by id chunks; only `next === null` ends it. At most 3 fetches in flight, each read whole into a Blob, so a body that drops mid-file is retried. Network failures are retried twice. An expired URL (403 from storage) re-asks its page once.
  - `zip.ts`, `runZip` on client-zip 2.5.1: one stream or Blob parts.
- **A failure ends the current archive cleanly** with the files it has (an empty one is dropped, and an empty stream is aborted). *Retry* continues from the failed photo as the next part, so a streamed 2 GB file never starts over (agreed with lane A). *Cancel* aborts; saved parts stay.
- **The runner** `components/gallery/downloads/zipRunner.ts` implements lane B's `ZipRunner`:
  - `prepare` opens `showSaveFilePicker` synchronously, in the click (stream), or resolves null (parts);
  - `run` maps `runZip`'s outcome to `{ ok } | { ok: false, reason, message, resume: { from, nextPart } }`;
  - *Download all* gets set folders unless the gallery has one set.
- **The panel** `ZipPanel.tsx` registers the runner on mount and renders the store's `zip`: the progress against the view's set counts, photos, bytes, parts saved, how many are waiting, and *Cancel*, *Continue download*, *Retry*, *Dismiss*. It sits above the phone's bottom bar, and bottom right from `sm`. Leaving the page asks first (lane B's `beforeunload`).
- **Tests:**
  - zipNames, parts, urlQueue and zip (real archives read back);
  - the runner (19: the picker opened synchronously, names, folders, Part 2 from the failed photo, the stream target);
  - the panel on the page (Download all/set, the progress against the view's count, Cancel, Retry with one action id) and its words.
- **S9.3 and Verification 4, run on 2026-12-02 by lane C**, against master `60602f3` under `next dev`, local D1 and R2 only.
  - **The gallery:** "Big Wedding", sharing, 600 photos in three sets (Ceremony 300, Party 200, Portraits 100). The originals were random 3.0–3.8 MB files, 1.90 GiB in all, with `IMG_0001.jpg` repeated within Ceremony and across Party. A SHA-256 manifest was written at seed time.
  - **Chromium (Playwright 157, headless), *Download all*, streamed:**
    - The picker's native dialog cannot be clicked in automation, so `showSaveFilePicker` was replaced by an OPFS file handle: the same `FileSystemWritableFileStream`.
    - Identify (the Turnstile test key) came first, then *Continue download*. The picker was called in the click with `Big Wedding.zip`.
    - The ZIP was 2,039,875,130 bytes in 106 s.
    - **Memory:** the JS heap, sampled every 2 s over CDP (`Performance.getMetrics`), stayed between 16 and 41 MB from start to end, not rising with the file. This is the heap only: the browser process could not be measured, because listing processes is not used here. Blobs live outside the heap and are disk-backed past Chrome's in-memory limit.
    - **Unzipped and checked in the page:** 600 of 600 entries are STORE. The paths are `Ceremony/…`, `Party/…`, `Portraits/…`, with `Ceremony/IMG_0001 (2).jpg` for the repeat. All sizes and SHA-256s match the originals.
  - **The panel:**
    - mid-way it read "35 of 300 photos · 105 MB", with the progress bar at 35 of 300 from the view;
    - *Cancel* gave "Cancelled.", and the aborted file was left at 0 bytes;
    - a reload during a ZIP raised Chrome's `beforeunload` prompt, and staying kept the page.
  - **Firefox 160 (headless, WebDriver BiDi, downloads to a folder), *Download set* on Party:**
    - `Big Wedding - Party - Part 1.zip` was 522,003,392 bytes (≤ 500 MiB) with 156 entries; `… - Part 2.zip` was 157,931,752 bytes with 44.
    - The panel said "Downloaded 200 photos in 2 parts." All 200 entries match the manifest in order, name, size and SHA-256.
    - Firefox's peak memory was not measured, for the same reason as Chromium's process.
  - **Not covered here:** the real picker's dialog and Safari, which are the owner's. Afterwards the server and browsers were stopped, and the seeded objects and downloads deleted.

**Commit 7 (T9.6, M2), lane B, 2026-12-02.**
- **The route:** `kind: 'favourites'` (`{ action, kind, size, cursor? }`; no photo ids: the browser never lists them) walks the gallery set by set like `all`. It keeps only the photos in the visitor's OWN favourites list (`downloadPageStatement`'s `favouritesOf`: an `EXISTS` on `pk_favorites`, the list found through `uq_favorite_lists_system`), ready and visible, in the gallery's order.
  - It writes one event of kind `favourites` (`set_id` null) and no per-photo counters (open question 5).
  - **Cost:** a page reads the set's photos until it has 40 favourites, so a whole favourites ZIP reads about the gallery's photos once. Driving the walk from the list instead would sort every favourite on every request.
- **The browser:** lane C's `urlQueue` pages favourites by the cursor (only `single` still sends id chunks). The runner names the archive `<Gallery> - Favourites.zip`, flat (no set folders; duplicate names become `(2)`). The panel says *Your favourites* with no total, because hidden photos are left out by the server.
- ***Download my favourites*** is in the review's top row (`SelectionReview`), shown when the visitor has favourites and a ZIP runner is registered.
  - `ZipButton` gains `ready`. The click starts the hearts queue's flush (`flushAll`), and the store awaits it after `prepare` and before the first page, so a heart given a moment ago is in the ZIP.
  - A failed flush does not stop the ZIP: it holds what the server has.
- **The submitted selection** needs nothing more: a submitted favourites list is the same list (it is locked, not copied).
- **Tests:** the route (own favourites only, hidden left out, the order across sets, one event, none without favourites), the request parser, the queue's cursor paging, the runner's name and flat entries, the store's `ready`, and the button through `GalleryApp` (the heart's flush before the ZIP's first page).

## Checklist

- [x] T9.1 Rules, `downloadRights`, PIN storage, migration, events and counters, purges, cards
- [x] T9.2 `POST /g/<slug>/download` in `worker.ts`, `mk_`, PIN route, limits (S9.1: the guard and the two D1 calls tested; the bundle size waits for `build:worker`)
- [x] T9.3 Single downloads, identify reuse, PIN dialog, share sheet, the view's rules (Verification 2 done in Chrome and Firefox; the iPhone is the owner's)
- [x] T9.4 Browser ZIPs: stream to disk, parts, names, progress, cancel, retry (S9.3 and Verification 4 done in Chromium and Firefox: a 2 GB stream with a flat JS heap, parts ≤ 500 MiB, every file's hash; Safari and the real picker are the owner's)
- [x] T9.5 The Downloads tab and the single-download badge
- [ ] Verification 1–6: 2 and 4 done (Chrome, Firefox); 1, 3 and 5 by the route and component tests; the iPhone, Safari and the real save picker are the owner's; `build:worker` passes and S9.1's size is over its bound, accepted by the owner (commit 3 notes); S9.2 once deployed
- [x] **M1 done** (its tasks; the device checks stay under Verification)
- [x] M2: T9.6 favourites ZIP

## Note from Phase 6 M2 (lane A, 2026-11-26)

Phase 6 T6.8 (protected delivery, p06 open question 7) stores a **protected** gallery's thumbnails and
display copies in the private `originals` bucket, served only by `worker.ts`'s image route. So a web-size
download presigns from the bucket the gallery's `delivery` names: `media` for public galleries (or
simply its public URL), `originals` for protected ones. `downloadRights` and the route take `delivery`
as an input; a test covers both.

## Note from Phase 5 M5 (lane A, 2026-12-02)

A replaced original lives under a new folder: `galleries/<g>/<p>/<original_rev>/original.<ext>`
(`photos.original_rev`, NULL for every original uploaded before M5, which keeps the old key). The
download route reads `p.original_rev` with the photo and builds the key with `originalKey(…,
original_rev)`; `edge/gallery/download.test.ts` covers a replaced photo. Its derivatives keep the
`…/<rev>/` path, with a new `rev` per replace or reprocess.

## Open questions

**Answered by the owner on 2026-12-01: 1–10 as recommended.** Phase 7's D7.23 (one `settings.identify`
for proofing and downloads) is folded into D9.1, D9.2, D9.4, D9.5, D9.10, D9.11 and the errors table.

Each with a recommendation; the owner can answer "agreed except …".

1. **What *After selection* means** (the mockup: "Downloads unlock automatically once the client submits
   their selection — or when you mark the gallery delivered"). A selection gallery never serves an
   original (index → Image quality), so a submitted selection cannot unlock full resolution while the
   gallery is still a selection gallery. a. **Rename it *After delivery*: closed until Phase 8's
   delivery makes the gallery a sharing one, then full resolution** (and web). b. After submit, web size
   (the watermarked proofs) of the submitted photos; full resolution after delivery. **Recommendation:
   a.** One clear moment ("when you deliver") and no watermarked files in the client's hands as if
   they were the delivery. b can be added later as its own mode.
2. **May a selection gallery offer web-size downloads** (the watermarked proof) at all? **Recommendation:
   yes, but only when the photographer picks *Web size*; the default for selection is *Off*.** It is the
   Portrait preset's "web-size downloads, watermarked previews", and the files are what the client
   already sees on screen.
3. **On a sharing gallery in *Full resolution*, offer both sizes?** **Recommendation: yes**: *Original*
   and *Web size* in the download menu; ZIPs default to *Original*. Phones and social media want the
   small file; the mockup's "Web download 2048 px".
4. **Ask for an email: verified or not?** Verifying means an email to the visitor (D3.15: caps per
   recipient and overall, no name in the subject). **Recommendation: not verified, and Phase 9 sends no
   email to visitors.** The address is what the visitor typed, shown to the studio as typed; the index
   asks for "a name or an email", not a proven one. If verification is wanted later, it follows D3.15
   (2 a day per recipient, a daily cap, `List-Unsubscribe` is for reminders only).
5. **Per-photo download counts: singles only, or ZIP members too?** **Recommendation: singles only**
   (D9.7); a ZIP is counted once, by action, with its photo count. Counting each ZIP member writes ≈ 4
   rows per photo (≈ 3,200 per full-gallery ZIP); "Most downloaded" then means "most saved one by one",
   which is the more telling number anyway.
6. **ZIPs outside Chromium: parts, or a Service Worker that streams?** A Service Worker can stream a ZIP
   of any size to the downloads folder in Firefox and Safari too (the StreamSaver pattern), but adds a
   worker script, a scope under `/g/`, and its own failure modes (a SW killed mid-download on iOS).
   **Recommendation: parts now** (D9.8: ≤ 500 MB desktop, ≤ 200 MB phones); revisit if clients complain.
7. **PIN limits**: 5 wrong an hour per IP, 20 a day per gallery, 4 digits, a 30-day cookie.
   **Recommendation: as listed.** The mockup says 4 digits; the per-gallery cap is what makes 4 digits
   safe. A 6-digit option can come later without a migration (the sealed value holds any length).
8. **`client-zip` as a dependency** (MIT, ≈ 3 KB, no dependencies, streams, ZIP64). The other choices are
   `fflate` (larger, compression we do not need) or our own STORE writer (≈ 200 lines, CRC-32 already in
   `lib/images/metadata/bytes.ts`). **Recommendation: `client-zip`**: small and proven on multi-GB
   archives; our own writer is the fallback if the dependency is refused.
9. **Archive and entry names**: `<Gallery title> - <Set>.zip`, set folders inside *Download all*, the
   photographer's filenames. **Recommendation: as listed.** Filenames are already visible to anyone who
   downloads; a client may want them to match the photographer's numbering when asking for prints.
10. **The Downloads tab in M1 or with Phase 11?** **Recommendation: M1** (commit 2, a small list over
    `download_events`): "did they get the files?" is the first question after delivery, and Phase 11
    is later.

## For other plans (when this plan is approved)

- **Phase 7:** identify's gallery condition widens (D9.4); `PATCH …/visitor` adds an email to an
  identified visitor; `GALLERY_DEPENDENT_DELETES` gains the download tables before `visitors`; the guard
  covers `downloads/pin`.
- **Phase 8:** delivery (T8.4) switches the purpose to sharing, which opens *After delivery* galleries
  (D9.2); its email may say "your photos are ready to download".
- **Phase 10:** `expires_at` closes downloads (`downloadRights` takes `now`); the reminder emails'
  "Download all" link opens the gallery with the ZIP panel (`#download-all`).
- **Phase 11:** `download_events` and `photo_downloads` are its inputs (counts, lists, most downloaded);
  it decides IP retention on the visitor, and the analytics privacy notice.
- **Phase 4:** Settings → Galleries gains the download defaults (its comment says so).
- **Index:** Phase 9 row → `draft`; decisions *ZIP downloads* (browser, `client-zip`, parts) and
  *Analytics* (identity reused from Phase 7) linked; Data model row 9 → `download_events`,
  `photo_downloads`, two `galleries` columns.
