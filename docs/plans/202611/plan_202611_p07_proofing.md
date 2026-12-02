---
title: "Phase 7: Proofing"
type: plan
status: in-progress
updated: 2026-11-27
related: [plan_202611_mvp.md, plan_202611_p03_relay_email.md, plan_202611_p05_galleries_upload.md, plan_202611_p06_client_gallery.md, plan_202611_p08_review_delivery.md, plan_202611_p09_downloads.md, plan_202611_p11_dashboard_analytics.md, ../../architecture.md, ../../recipes.md, ../../../AGENTS.md]
---

# Phase 7: Proofing

> **Approved by the owner on 2026-11-27.** Every open question as recommended, except question 1:
> who is asked what is a gallery setting (D7.23). The cost analysis (*The cost question*) decides
> where each write runs.

## Goal

A client in a gallery hearts photos and watches a progress bar against the number of photos included.
They review the selection, remove photos (with undo), add a note and submit it. The studio is emailed,
the selection is locked, and the client can reopen it. In M2 the client also leaves notes on photos
(a private thread with the studio) and asks for retouches with chips. In M3 they sort photos into named
lists, share a list, continue on another device, and a commercial gallery shows approve and reject
instead of hearts. The photographer sees hearts, notes and retouch requests in the gallery manager and
answers notes. The full *Selections* screen, filename export and the retouch checklist are Phase 8's.

**And it must fit the free plan:** a heart costs no Next request. The hot write is answered by
`worker.ts`, batched by the browser; only rare writes (who you are, submit, a note) go through Next.

**Done when (M1, the selection):**

- A published gallery with proofing on shows a heart on every photo (grid and lightbox) and a favourites
  bar: "12 of 50 included", a `Progress` bar, *Review & submit*. With no number included, it shows the
  count alone. On phones the bar sits at the bottom, with the 2-column grid.
- At the first heart, a dialog asks for a name (required) and an email (optional), with Turnstile. The
  name is saved for this gallery, in this browser, through a signed per-gallery cookie (`mp_`). Later
  hearts need no further check.
- Hearts feel instant (optimistic): the browser sends them in batches (≤ 50 changes a request) to
  `POST /g/<slug>/proof`, answered by `worker.ts`. A reload shows the same hearts: the visitor's state
  is injected into the page with no extra request.
- **Review & submit** (`#selection`): the selected photos, remove with undo, the count against the
  included number (over the limit is allowed and shown in the alert tone; no price), an optional note,
  *Submit N photos*, then a confirmation and *Make a change* (reopen). A submitted selection is locked:
  no heart changes and no retouch changes until it is reopened.
- The studio gets one email per submission (`proofing.submitted`, to the account email): the gallery,
  the visitor's name (never in the subject), the count against the included number, the note, and a
  link to the gallery manager.
- The manager shows a heart count per photo. A *Proofing* card lists each visitor: name, email, count,
  submitted or not, and the note. *Hide* and *Delete* refuse a photo in a submitted selection (409, with
  how many). New gallery and the manager's *Settings* tab carry the proofing settings: on/off, the
  number included, notes, retouch requests and show filenames.
- The purges delete proofing rows: photo rows through `PHOTO_DEPENDENT_DELETES`, and visitors and lists
  through a new gallery-level hook.
- **Measured:** a proof write costs ≤ 3 ms CPU median and ≤ 6 ms p95 in `worker.ts` (S7.2). A gallery
  view stays within Phase 6's budget, plus the visitor's own rows.
- `npm run ts-check` and `npm run test` green; `npm run preview` serves the hearts through `worker.ts`.

**M2 (notes and retouch, before Phase 8):**

- In the lightbox: *Notes for <studio>*, a thread between this visitor and the studio (other visitors
  never see it), and *Ask for a retouch* chips (Remove object, Black & white, Brighter, Crop tighter, Skin
  softening).
- The manager shows note and retouch badges, plus a photo drawer with each visitor's thread, a reply
  box and their retouch requests. Unread notes are marked.
- At most one email an hour per gallery to the studio about new notes (`proofing.notes`).

**M3 (lists, sharing, approval):**

- Named lists (*+ New list*, up to 10 per visitor), with *Add to list* in the lightbox and list tabs in
  the review.
- *Share list*: a revocable read-only link to one list. Whoever opens it still needs the gallery's
  password.
- *Continue on another device*: a 7-day link that opens the same selection elsewhere.
- **Approval mode** (C6): approve/reject buttons instead of hearts, filenames shown. The approved photos
  are the selection.

- **Depends on:** Phase 3 (jobs, the email job, templates with `load`), Phase 5 M1–M3 (galleries,
  photos, `photoDependents.ts`, the purges, the manager, New gallery), and Phase 6 M1. Phase 6's hooks
  are `worker.ts`, the edge handler, the `mv` cookie and the HKDF keys. Its client app — `GalleryApp`,
  grid, lightbox and the `scrim` and `lightbox` tokens — is T6.5–T6.7: **T6.5 and T6.7 are on master since
  `3b47e39` (2026-11-26); T6.6, the lightbox, is in progress.** Commit 4 starts after T6.6.
  **Unblocks:** Phase 8 (needs M1 and M2), Phase 9 (reuses the identify step for download email
  capture), Phase 11 (`visitors`, list timestamps and unread notes).
- **Mockups:** `ClientGallery.dc.html` (heart per photo, favourites progress, *Review & submit*),
  `ClientLightbox.dc.html` (favourite, add to list, retouch chips, notes, keyboard F), `ClientSelection.dc.html`
  (review, remove with undo, count against the included number, note, submit → confirmation → reopen),
  `Mobile.dc.html` (favourites bar, bottom nav), `GalleryEditor.dc.html` (heart and note badges,
  *Favorites & proofing* toggle), `NewGallery.dc.html` (photos included, comments, retouch requests,
  show filenames; the Commercial preset's approve/reject).
  **Deviations:** no prices or extras (index → No sales: "Extra photos × €8", *To pay* and *Buy a print*
  are cut). There is no "Signed in as". The header shows the visitor's name with *Not you?*. *Download
  favorites* waits for Phase 9. *Find me*, the slideshow and the print CTA are cut. *Compare* is Phase 6
  M2's.
- **Scope (feature IDs):** H1–H6, H8–H9 (H7 extra-photo prices is cut) and C6 (approve/reject). By
  milestone: favourites, progress, review, submit, reopen and lock (M1); notes and retouch (M2); lists,
  sharing a list and approve/reject (M3). The index's open question 1 (client identity) is answered by
  D7.3 and D7.16.

## Starting point (verified 2026-11-26 against master `24116a1`)

- **Phase 5 is M1–M3 done.** Migration `0006_galleries.sql`:
  - `galleries` holds `purpose` (`selection`/`sharing`), `status` (`draft`/`published`),
    `access`/`password_version`, `settings` JSON (≤ 16 KB), `content_version` and `deleted_at`.
  - `photo_sets`.
  - `photos` has `status` (`uploading`/`ready`/`deleted`), `hidden`, `filename` and `sort_key`. A
    composite FK `(set_id, gallery_id)` points at `photo_sets (id, gallery_id)`. `photos` has **no
    UNIQUE `(id, gallery_id)`**, so nothing can reference a photo *and* its gallery yet.
  - There are no cascades: the purges delete dependents, then photos, then sets, then the gallery.
- **`lib/galleries/photoDependents.ts`** (D5.24) holds the empty hooks, relay-safe with type imports
  only:
  - `PHOTO_DEPENDENT_DELETES: ((photoIds) => Statement)[]`.
  - `photoChangeGuard(galleryId, photoIds, action)`, an async no-op. `bulkPhotos` (`manager.ts`) awaits
    it **before** `getPhotos` and the batch, so a real guard there would be a read-check-write across
    two round trips (AGENTS.md → Data rules).
- **`lib/galleries/purge.ts`**: `media.purge` and `gallery.purge` run `PHOTO_DEPENDENT_DELETES` before
  every photo-row DELETE, ≤ 90 ids a page (D1 allows 100 bound parameters a query). The last
  `gallery.purge` batch deletes the sets and the gallery. **There is no gallery-level hook** for rows
  that reference the gallery but not a photo (visitors, lists).
- **`lib/galleries/gallerySettings.ts`** is import-free, with no proofing fields. It is reached by
  `worker.ts`, the relay and the browser. `parseGallerySettings` returns `{ value, invalid }`. A PATCH
  merges with `json_patch` (D5.10), and every gallery edit bumps `content_version`
  (`galleries.ts → bumpContentStatement`).
- **Phase 6 M1 is commits 1–4 done (T6.1–T6.4)**; T6.5 and T6.7 (the client app, the tokens) landed after
  this check (`3b47e39`); T6.6 (the lightbox) is open. `src/lib/edge/routes.ts`: `galleryRoute(pathname, method)` matches **GET/HEAD only**,
  `/g/<slug>` and `/g/<slug>/data`; anything else under `/g/` is the 404 page. `handler.ts` runs one D1
  batch (the gallery by slug + the studio row), then the cached sets and photo page. The view is a
  union on `kind` (`gallery` | `gate`). The development hosts are `app/g/[slug]/route.ts` and
  `app/g/[slug]/data/route.ts`, which answer 404 unless `NEXTJS_ENV=development`.
- **`lib/edge/gallery/access.ts`**:
  - `deriveGalleryKeys` derives three HKDF keys from `SETTINGS_ENCRYPTION_KEY`: access, preview and
    visitor (salt `memoria:gallery:salt:v1`).
  - Access cookies are `mg_<12 hex>`.
  - `mintVisitorCookie`/`verifyVisitorCookie` handle `mv` = `v1.<22-char id>.<MAC>`, 1 year.
  - `setCookieHeader` sets `Path=/`, `HttpOnly`, `SameSite=Lax` and `Secure` over HTTPS.
- **`app/api/g/[slug]/access/route.ts`** is the reference public write. It runs same-origin → a per-IP
  counter → parse → Turnstile → the gallery → the failure limit → the work. `verifyTurnstile`
  (`server-only`) accepts the actions `login` and `gallery-gate`.
- **Rate limits** (`lib/security/rateLimit.ts`): `hitRateLimits` (count first, one batch) and
  `isOverLimit`, with buckets in `rate_limits` (`server-only`, `@repo/db/client`). `ipKey` is an HMAC
  over the day and the /64. `lib/security/request.ts` (`readCookie`, `isSameOrigin`, `clientIp`) has
  no imports.
- **Email** (Phase 3):
  - `emailJobStatement({ template, to, params, now, when?, ref?, id? })` joins the caller's batch;
    `nudgeRelay()` follows.
  - Templates in `lib/email/templates/` (`registry.ts`) are pure, with an optional relay-safe `load`.
    `galleryReady.ts` is the model: ids in `params`, data read at send time.
  - `notices.ts` builds security notices only when they are on and mail is configured.
  - On `done`, the runner drops `params`.
  - **AGENTS.md → Emails to visitors** (D3.15): a cap per recipient and overall, and visitor-typed names
    never in a subject or a From/Reply-To header. Names are stripped of control and bidi characters and
    limited to 60 characters.
- **UI**: `packages/ui` has `button`, `chip`, `dialog`, `input`, `segmented`, `tabs`, `toggle`,
  `radioCards`, `swatchPicker` and `typography`. There is **no `Progress`**: Phase 5's `UploadPanel`
  draws its own `role="progressbar"`. `LIGHTBOX_EXTRAS` (`fav`, `favFg`) is Phase 6 T6.7's (on master
  since `3b47e39`).
- **The manager** (`GalleryManager.tsx`) has the tabs *Photos* and *Settings* (cards: order, delete).
  Its comment reads "Selections, Downloads and Activity tabs come with Phases 8, 9 and 11".
  `listManagerPhotos` pages ≤ 200 photos by `sort_key`.
- **Limits that shape the design** (Cloudflare's D1 limits page; check before building):
  - 100 bound parameters a query.
  - Each statement of a batch counts toward the queries per Worker invocation: 50 on the free plan.
  - 10 ms CPU a request; 100k requests, 5M rows read and 100k rows written a day.
- No `visitors`, `favorite_lists`, `favorites`, `photo_comments` or `retouch_requests` table exists.

## The cost question

### What proofing costs

| Action | How often (one client, a 600-photo wedding) | Host | Worker requests | Rows written (incl. indexes) |
| --- | --- | --- | --- | --- |
| a view, identified visitor | 5–20 | `worker.ts` (Phase 6 page + the visitor's state, D7.8) | 1 | 0 |
| who you are (name, Turnstile) | 1 per device | Next | 1 | ≈ 8 (visitor, 2 lists, rate limits) |
| hearts on/off | 100–400 changes | `worker.ts`, batched ≤ 50 (D7.6) | 10–60 flushes | ≈ 3 per heart + 1 per flush |
| submit / reopen | 1–3 | Next | 1 each | ≈ 3 + the email job |
| a note | 0–30 | Next | 1 each | ≈ 4 + at most one digest job an hour |
| retouch chips | 0–20 | `worker.ts` (same batch as hearts) | in the flushes | ≈ 3 each |

A busy client spends ≈ 100 Worker requests and ≈ 2,000 rows written. The daily budget (100k requests,
100k rows written) covers about 50 such clients a day, more than one photographer needs. Reads: a view
by an identified visitor reads their own rows (≤ a few hundred). A heart flush reads ≤ the list's size
(the cap check, D7.10).

### Options for the hot write (hearts)

| | Option | CPU per write | Requests | Cost to build |
| --- | --- | --- | --- | --- |
| A | Next route per heart | est. 6–10 ms (Next route handlers: `/robots.txt` measured median 6, p95 14) | one per heart | low |
| B | **`worker.ts` answers `POST /g/<slug>/proof`, the browser batches ≤ 50 changes** | est. 1–3 ms (two cookie MACs, a small JSON, two D1 round trips; cf. the gallery page ≈ 2–3 ms) | one per flush | medium: import-free builders and a parser, the edge `edge-graph` walk |
| C | B without batching | est. 1–3 ms | one per heart | medium |

**Recommendation: B.** Hearts are the only frequent visitor write. B keeps them off Next, on any
hostname, at the same cost class as the gallery page. Batching cuts requests and `rate_limits` writes
by 10–50×. Rare writes need Turnstile, the relay nudge or the email job builder; none of those is
edge-safe, and all are worth their 6–10 ms. They stay **Next routes** (the house pattern). Their CPU is
watched in the tail (S7.3).

### Measurement plan (gates)

| # | When | What | Pass |
| --- | --- | --- | --- |
| S7.1 | commit 2, local (`npm run preview`) | `worker.ts` answers `POST /g/<slug>/proof` with a ≤ 12-statement batch through `d1Db(env.DB)`; `edge-graph` walks the new public builders and the parser | guard passes; the bundle grows < 20 KB; a 50-change flush runs ≤ 12 statements and ≤ 100 parameters each (a test asserts both) |
| S7.2 | after M1, production (the owner deploys) | the tail's `cpuTime` for `/g/*/proof` over a real session of 300 hearts, and for `/g/<slug>` of an identified visitor with 300 favourites | proof median ≤ 3 ms, p95 ≤ 6 ms; the page within S6.3's budget + ≤ 1 ms |
| S7.3 | during M1–M3 use | the tail for `POST /api/g/*` (Next: identify, submit, notes) | no `exceededCpu`; any → move that route to `worker.ts` (its statements are already builders) or bring Workers Paid to the owner |

## Decisions

| # | Decision | Why |
| --- | --- | --- |
| D7.1 | **Two hosts by frequency.** `worker.ts` answers the hot path: the visitor's state injected into the page, and `POST /g/<slug>/proof` (hearts, approve/reject, list membership and retouch chips as one batched op list). Next answers the rare writes under `/api/g/[slug]/…`: who you are (Turnstile), submit, reopen, notes, lists (create, rename, delete, share) and the continue link. Everything under `/g/` stays `worker.ts`'s; everything under `/api/` stays Next's. | The cost question; rare writes need Turnstile, `nudgeRelay` and `emailJobStatement`, which are not edge-safe; the routing rule stays one line. |
| D7.2 | **Proofing is a gallery setting**, in `settings.proofing` (D5.10, no migration): `{ enabled: boolean \| null, mode: 'favourites' \| 'approval', included: number \| null, notes: boolean, retouch: boolean, filenames: boolean }`. `enabled: null` (the default, and every gallery created before Phase 7) means *by purpose*: on for selection galleries, off for sharing ones. `included` is 1–5000 or null (no number). Defaults: `notes` and `retouch` true, `filenames` false. Parsed field by field by the import-free `parseGallerySettings`; an invalid field reads as its default. Choosing *Approve or reject* in New gallery prefills `filenames: true` (the Commercial preset). | Later phases already add fields here; existing galleries get proofing without a backfill; Phase 8's delivery turns proofing off by switching the purpose unless the photographer set it explicitly. |
| D7.3 | **Who you are: asked at the first heart, once per gallery and browser** (what is asked: D7.23; below, the default `name`). `POST /api/g/[slug]/visitor` `{ name?, email?, turnstileToken }`. The order is the public-write order (D6.10): same-origin → per-IP counter (20 an hour) → parse (name trimmed, control/format/bidi characters stripped, 1–60 characters; email through `parseEmailAddress`, optional) → Turnstile (action `gallery-proof`) → the gallery (published, proofing on, else 404; a password gallery needs a valid `mg_` cookie, else 401 `GALLERY_LOCKED`) → a per-gallery daily cap (500 identities a day → 429) → one batch: the `visitors` row (with the `mv` id when that cookie is valid), its `favourites` list and its `rejected` list. The response sets `mp_<12 hex of the gallery id>` and returns the state. A drafted gallery opened by a preview link shows proofing **read-only** ("Proofing starts when the gallery is published"): no visitor is created on a draft. | The index's proposal for open question 1; Turnstile once per visitor, not per heart; the studio can tell selections apart by name; no account, no password for the client. |
| D7.4 | **The proofing cookie** `mp_<12 hex>` = `v1.<visitor id>.<MAC>`, MAC = HMAC-SHA256(proof key, `proof\|v1\|<full gallery id>\|<visitor id>`). The proof key is a **fourth HKDF info**, `memoria:gallery-proof:v1`, beside access, preview and visitor (D6.9). It lasts 1 year, with `Path=/`, `HttpOnly`, `SameSite=Lax` and `Secure` over HTTPS. Named by the gallery id, it survives *New link* (the slug changes). A password change ends the access cookie, not this one, so the selection is still there after the new password. *Not you?* clears the cookie (`Max-Age=0`, through `POST /api/g/[slug]/visitor/forget`). | A MAC of one kind never verifies as another; the full id in the MAC stops a cookie of gallery A writing to gallery B; no D1 read to recognise the visitor. |
| D7.5 | **Visitor writes after the first are authenticated by the cookie, not by Turnstile.** Every proofing write (edge or Next) checks, in order: same-origin → the `mp_` cookie's MAC → a per-visitor rate limit → the gallery (published, proofing on, the setting the op needs) → the access cookie of a password gallery → the write. The write's SQL itself requires the visitor row and list of **this gallery** (`… WHERE l.visitor_id = ? AND l.gallery_id = ?`), so an id from another gallery changes nothing. **This amends AGENTS.md's public-write rule** (Turnstile before any write). The proposed wording is *Docs*, commit 2, and it needs lane A's approval. A guard, **`visitor-routes-require-visitor`**, checks that every `app/api/g/**/route.ts` except `access` and `visitor` calls `requireVisitor(req, slug)` first. | Turnstile per heart is impossible to use; the cookie is minted only after a Turnstile check, like an admin session after sign-in; the guard keeps the exception narrow. |
| D7.6 | **Hearts are batched, idempotent ops.** The browser keeps a queue, keyed by (op, photo, target), where the last op wins. It flushes after 800 ms without a change, at 50 queued changes, on `visibilitychange: hidden` (`fetch` with `keepalive`), and before submit. `POST /g/<slug>/proof` takes `{ v: 1, ops: [...] }` (≤ 50 ops, ≤ 8 KB). Each op is `{ op: 'heart', photo, on }`, `{ op: 'verdict', photo, value: 'approve' \| 'reject' \| 'none' }`, `{ op: 'list', list, photo, on }` or `{ op: 'retouch', photo, kind, on }`. Ops **set** a state, never toggle one, so a retried flush is harmless. The answer is `{ data: { applied, refused: [{ i, reason: 'locked' \| 'photo' \| 'cap' \| 'off' }], counts } }`. The UI rolls back refused ops and shows one message per reason. A failed flush is retried with backoff (1, 5, 15 s) and keeps the optimistic state; after three failures: "Your last changes were not saved. Try again." | The index's open "debounce or batch" answered; one flush ≈ one Worker request and one `rate_limits` row; set semantics make retries and two tabs safe. |
| D7.7 | **One flush = at most 12 statements, every one set-based.** The ops are grouped: one `INSERT … SELECT … WHERE p.id IN (…)` for every heart on, one `DELETE … IN (…)` for every heart off, the same per named list (≤ 3 lists a flush, else 400) and per retouch kind (on/off), and the approve/reject pair (insert into one list, delete from the other). ≤ 50 ids keep each statement under D1's 100 parameters. Each INSERT joins `photos p` on `p.gallery_id = l.gallery_id AND p.status = 'ready' AND p.hidden = 0`, so a hidden, deleted or foreign photo is skipped (refused as `photo`), and requires `l.submitted_at IS NULL` for the favourites and rejected lists and for retouch, so a locked selection is skipped (`locked`). The `refused` list comes from comparing each statement's `changes` with what was asked. When a statement changed fewer rows than asked, a follow-up read of ≤ 50 ids names which ones (rare). | D1's per-invocation query limit (50 on the free plan) and 100 parameters a query; invariants in the write, not in a read before it (AGENTS.md). |
| D7.8 | **The visitor's state rides on the page.** `handler.ts` adds the visitor statements to its first D1 batch when the request carries a valid `mp_` cookie for this gallery. The statements read the visitor row, its lists (with `submitted_at`, `note`, `share_token` present), its list memberships joined with `photos` (ready, not hidden) and its retouch rows. In M2 they also read the photo ids where it has a thread. The view gains `proofing` (the settings, D7.2) and `me` (that state, or null). Neither enters the cached photo JSON (D6.8), which stays per gallery. `/data` carries no state. With `filenames` on, the cached photo tuple gains the filename (the settings PATCH bumps `content_version`, so the cache key changes). | One request per view, as in Phase 6; the shared cache never holds a visitor's data; the page response is already `private, no-store`. |
| D7.9 | **Submit and reopen.** `POST /api/g/[slug]/selection/submit` `{ note? }` (≤ 1000 characters) runs one batch: the favourites list → `submitted_at = now, last_submitted_at = now, submit_count + 1, note`, only `WHERE submitted_at IS NULL AND EXISTS (a ready, visible favourite)`, then the `proofing.submitted` job conditioned on `changes() > 0` (D7.13). An empty selection gets 400 `EMPTY_SELECTION`; an already submitted one gets 200 with the state. `POST …/selection/reopen` clears `submitted_at`, sets `reopened_at`, and sends **no email**: the manager shows "Reopened". A resubmit emails again. Over the included number is allowed: the review says "52 selected — 2 over the 50 included" in the alert tone, and the email says the same. The photographer decides (no prices). | The mockup's flow; reopening is the client's own (*Make a change*); the studio learns of the final state from the next submit email; a counted lock in SQL, not a read first. |
| D7.10 | **Sizes are capped in the writes**: 2,000 photos a list (each heart INSERT also requires `(SELECT count(*) FROM favorites WHERE list_id = ?) + <n> <= 2000`, a bounded read through the primary key); 10 named lists a visitor; 5 retouch kinds; notes ≤ 1000 characters, ≤ 200 notes a visitor and gallery. No counter column: counts are derived (the client from its state, the admin by a grouped read bounded by the gallery). | Hard bounds on rows a visitor can make; no counter to keep in step through the purges (a counter would need the purge to decrement it, beyond 100 parameters). |
| D7.11 | **The lock reaches the manager in the write.** Phase 5's guard hook becomes a **statement fragment**: `photoChangeGuard` keeps its pre-check (one bounded read: are any of these ≤ 90 photos in a submitted favourites list? → 409 `PHOTO_IN_SELECTION` "3 of these photos are in a submitted selection. Ask the client to reopen it first."), and a new export `PHOTO_LOCK_CONDITION` (`NOT EXISTS (SELECT 1 FROM favorites f JOIN favorite_lists l ON l.id = f.list_id WHERE f.photo_id = photos.id AND l.kind = 'favourites' AND l.submitted_at IS NOT NULL)`) is appended to `bulkHideStatement` (hide only) and `bulkDeleteStatement`, so a submit between the check and the batch still cannot lose a selected photo. **Move and show stay allowed** (D5.24 named move too: a move keeps the photo id, so the selection is intact). | AGENTS.md: invariants in the write; the pre-check gives a clear message; no read-check-write gap. |
| D7.12 | **Purges.** `PHOTO_DEPENDENT_DELETES` gains three builders, `favorites`, `retouch_requests` and `photo_comments` `WHERE photo_id IN (…)` (≤ 90 ids, through `ix_favorites_photo`, `ix_retouch_requests_photo` and `ix_photo_comments_photo`). A new **`GALLERY_DEPENDENT_DELETES: ((galleryId) => Statement)[]`** in `photoDependents.ts` deletes `favorite_lists` and then `visitors` of the gallery. `gallery.purge`'s last batch runs it before `deletePurgedGallerySetsStatement`, each statement guarded by the same "deleted, window passed" condition as the rest of that batch. `photoDependents.ts` stays relay-safe: it may import the import-free `public.ts` builders and nothing else. | Without the gallery hook the gallery row could never be deleted (FK from `visitors`); the guard condition keeps a restore racing the purge safe. |
| D7.13 | **Emails go to the studio only.** `proofing.submitted` goes to the account email, params `{ galleryId, listId }`. `load` reads at send time: the gallery (deleted → `GALLERY_GONE`), the list (no longer submitted → permanent `SELECTION_REOPENED`, a sentence in `views.ts`), the visitor's name, the visible count, `included` and the note. The subject is `<gallery title> — a selection was submitted`, with no visitor name. The body reads "Maria submitted 48 photos (of 50 included)", then the note as text and *Open the gallery* (`ctx.link('/admin/galleries/<id>')`). In M2, `proofing.notes` goes to the account email at most once an hour per gallery: dedupe key `proofing.notes:<galleryId>:<UTC hour>`, `runAfter` now + 15 min, no nudge (the cron picks it up). `load` counts visitor notes since the hour began (bounded) and says "3 new notes from 2 people on <title>" with a link, **without the notes' text**. Both are enqueued only when mail is configured (`isMailConfigured`, read once per request), like security notices. **No email goes to a visitor in Phase 7**, so D3.15's caps are not triggered. The name rules still apply: never in a subject or a From/Reply-To header; stripped and ≤ 60 characters (D7.3); escaped by the layout. | p03's notes for this phase (templates with `load`, D3.15) folded in; ids in the payload, data at send time (`galleryReady` model); a burst of notes is one email; nothing a stranger typed is mailed to a third party. |
| D7.14 | **Notes are private threads** (M2). A thread is (photo, visitor): the visitor's notes and the studio's replies to that visitor. `GET /api/g/[slug]/notes?photo_id=` returns this visitor's thread (≤ 100). `POST /api/g/[slug]/notes` `{ photoId, body }` requires `proofing.notes` on and a ready, visible photo; the limits are 30 notes per 10 minutes per visitor, ≤ 200 per visitor and gallery, and 1,000 a day per gallery. The studio replies with `POST /api/admin/galleries/[id]/notes` `{ photoId, visitorId, body }` (audited: ids only) and may delete any note (`DELETE …/notes/[noteId]`). Visitors cannot edit or delete. Opening a photo's drawer in the manager marks that photo's visitor notes read (`POST …/photos/[photoId]/proofing/read`). Notes stay open after a submit. Text is plain, rendered as text, never HTML. | The mockup's "Notes for Niko" thread; two visitors (bride and mother) do not read each other's notes; unread state feeds the badges and later Phase 11's "Needs your attention". |
| D7.15 | **Retouch requests** (M2) are a fixed set of kinds in a pure registry `lib/proofing/retouch.ts`: `remove-object` (Remove object), `black-white` (Black & white), `brighter` (Brighter), `crop` (Crop tighter), `skin` (Skin softening). The column is checked by shape, not by list, so a new kind needs no migration, and an unknown stored kind shows as "Other". One row per (visitor, photo, kind), set through the proof ops, locked with the submitted selection. `done_at` exists for Phase 8's checklist and is never written here. | The mockup's chips; free text belongs in a note; Phase 8 ticks them off. |
| D7.16 | **Continue on another device** (M3): `POST /api/g/[slug]/continue` mints `/g/<slug>?continue=<exp>.<MAC>`, MAC = HMAC(proof key, `continue\|v1\|<gallery id>\|<visitor id>\|<exp>`), valid for 7 days. `worker.ts` verifies it on the page request, sets the same `mp_` cookie, and the client strips the parameter (`history.replaceState`), as with preview links. It is not revocable within its 7 days. Shown as *Continue on another device* → copy link, with "Anyone with this link can change your selection." | The couple-on-two-devices case without accounts or email; the index's "email sign-in link later" stays possible. |
| D7.17 | **Named lists and sharing** (M3). Lists are `POST /api/g/[slug]/lists` `{ name }` (1–40 characters, ≤ 10), with `PATCH`/`DELETE …/lists/[listId]`; membership goes through the proof ops. *Share list* sets a random 128-bit `share_token` (base64url, `UNIQUE`); *Stop sharing* nulls it. `/g/<slug>?list=<token>` is answered by `worker.ts`: gallery access first (the password gate still applies), then a read-only view of that list (≤ 2,000 photos, through `favorites`' primary key, not cached), with the list name and "Shared by Maria". Named lists never lock and are never submitted. | Revocable at once (a row, not a MAC); a list link never bypasses the gallery's password; the mockup's "Print wall" and "Grandma". |
| D7.18 | **Approval mode** (M3, C6). With `mode: 'approval'`, every photo shows *Approve* and *Reject* instead of the heart. Approved photos are the `favourites` list (labelled *Approved*); rejected ones are the `rejected` list. A verdict op inserts into one and deletes from the other in the same batch. The review shows Approved, Rejected and Undecided counts. Submit is the same (D7.9), and the `rejected` list locks with it. Filenames show under each photo (D7.2 prefill). Keyboard: `A` approve, `X` reject, `0` clear. | Commercial clients sign off frames; one data model for both modes; Phase 8 exports the approved list exactly as a selection. |
| D7.19 | **Badges in the manager.** `listManagerPhotos` gains `hearts` (the number of visitors whose favourites list holds the photo), `notes` (`unread` \| `read` \| `none`) and `retouch` (the count of kinds). They come from one grouped read per page, bounded by the page's `set_id` and its first and last `sort_key` (3 parameters, not 200 ids), through `ix_favorites_photo`… joined on `photos`. The *Proofing* card (Settings tab while Phase 8's *Selections* tab does not exist) lists the gallery's visitors (≤ 200): name, email, selected count against included, *Submitted 7 Nov, 21:14* / *Reopened* / *Choosing*, and the note. A *Hearted* filter in the grid waits for Phase 5 M4's smart filters (T5.13). | The mockup's heart and note badges; the photographer sees activity without Phase 8; one bounded read per page. |
| D7.20 | **The client UI** lives in `components/gallery/proofing/`. A `ProofingStore` (outside React, `useSyncExternalStore`, like Phase 5's uploader store) holds the state, the queue and the flush. The UI parts: `HeartButton` (`aria-pressed`, label "Favourite photo N"; the heart uses `accent` in the grid and `fav` from `LIGHTBOX_EXTRAS` in the lightbox, as the mockups do), `IdentifyDialog` (`@repo/ui/dialog`, the prop-only `Turnstile`), `FavouritesBar` (top banner on desktop, bottom bar on phones), `SelectionReview` (the `#selection` hash view: Back returns to the grid), `ApprovalButtons`, `ListPicker`, `RetouchChips` (`Chip`), `NotesThread`, `ContinueLink`, `ShareListButton`. In the lightbox, `F` toggles the heart. Removing a photo in the review queues `heart off`, and *Undo* queues `heart on`. Coalescing makes an undo before the flush cost nothing. | The mockups' interactions; no server round trip per click; Back and keyboard behave as in Phase 6's lightbox. |
| D7.21 | **`Progress`** (`packages/ui/progress.tsx`, T7.7): `role="progressbar"`, `aria-valuemin`/`max`/`now` and `aria-valuetext` ("12 of 50 included"), with an `accent` fill, the `alert` tone over the maximum (the bar full, the text saying how many over), and no animation under `prefers-reduced-motion`. `value` without `max` renders nothing (the "no number included" case shows only text). Phase 5's `UploadPanel` switches to it. | The primitive the placeholder moved from Phase 0; two users at once justify `packages/ui`. |
| D7.22 | **Privacy.** A visitor's name and email are shown only in the admin, never to other visitors (a shared list says the name the visitor typed, and the share dialog says so). They are never logged: logs carry gallery, visitor and list ids. They are deleted with the gallery (D7.12). The identify dialog says: "Your name is shown to <studio name> with your favourites." Phase 11 adds the privacy notice for analytics. | AGENTS.md → never log a visitor's name or email; the client knows who sees their name. |
| D7.23 | **Who is asked what: a gallery setting** (owner, 2026-11-27, open question 1). `settings.identify` = `'none' | 'name' | 'email' | 'either'` (parsed by `parseGallerySettings`; an invalid value reads as `'name'`; the default for new galleries comes from Settings → Galleries, itself `'name'`). It governs Phase 7's identify and Phase 9's downloads alike (it replaces p09's `askEmail`), and the visitor is asked once, at the first heart or the first download. **`none`**: no question; identify takes only the Turnstile token (the dialog shows only when Turnstile wants an interaction), and the studio sees *Guest N* (N = the position by `created_at` among the gallery's visitors with neither name nor email, derived at read time, no column). **`name`**: name required, email optional (D7.3 as written). **`email`**: email required, name optional. **`either`**: one box, *Email or name*: a value with `@` must parse as an email (`parseEmailAddress`, else 400 `INVALID_EMAIL`), anything else follows the name rules. Emails are never verified and never mailed (D7.13, p09 question 4). The visitor's label everywhere in the studio (Proofing card, emails' body, Phase 8) is name, else email, else *Guest N*. **A setting changed after visitors exist**: the page's `me` (D7.8) carries what the row has, and the client asks again (prefilled) before the next heart or download when the row lacks what the setting now needs (`PATCH /api/g/[slug]/visitor`, the D7.5 checks). Hearts do not re-check on the server (the studio's preference, not a security boundary, and it would cost the hot path a read); **submit and downloads do**: 409 `IDENTITY_REQUIRED` brings up the dialog. | The owner's answer to open question 1; one setting for proofing and downloads; a label for every visitor without storing a counter. |

## Data (migration `0008_proofing.sql`)

(Renumbered from `0007` on 2026-11-26: Phase 4 M2's presets take `0007`.)

Forward-only once it reaches the remote D1. No cascades (D5.17): the purges delete these rows (D7.12).

```sql
-- Lets the proofing tables reference a photo AND its gallery (composite FKs, like fk_photos_set).
CREATE UNIQUE INDEX uq_photos_id_gallery ON photos (id, gallery_id);

CREATE TABLE visitors (
  id          TEXT NOT NULL,
  gallery_id  TEXT NOT NULL,
  mv_id       TEXT,                                  -- the mv cookie's id at identify (Phase 11); NULL without one
  name        TEXT,                                  -- typed by the visitor: stripped, 1–60 (D7.3); NULL when not asked (D7.23)
  email       TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CONSTRAINT pk_visitors PRIMARY KEY (id),
  CONSTRAINT uq_visitors_id_gallery UNIQUE (id, gallery_id),
  CONSTRAINT fk_visitors_gallery FOREIGN KEY (gallery_id) REFERENCES galleries (id),
  CONSTRAINT ck_visitors_name CHECK (name IS NULL OR length(name) BETWEEN 1 AND 60),
  CONSTRAINT ck_visitors_email CHECK (email IS NULL OR length(email) BETWEEN 3 AND 254),
  CONSTRAINT ck_visitors_mv CHECK (mv_id IS NULL OR length(mv_id) = 22)
);
-- The Proofing card (newest first), the daily identify cap and the gallery purge.
CREATE INDEX ix_visitors_gallery ON visitors (gallery_id, created_at);

CREATE TABLE favorite_lists (
  id                TEXT NOT NULL,
  gallery_id        TEXT NOT NULL,
  visitor_id        TEXT NOT NULL,
  kind              TEXT NOT NULL,                   -- favourites | rejected | named
  name              TEXT,                            -- named lists only
  submitted_at      TEXT,                            -- favourites only; NOT NULL = locked (D7.9)
  last_submitted_at TEXT,
  reopened_at       TEXT,
  submit_count      INTEGER NOT NULL DEFAULT 0,
  note              TEXT,                            -- the note sent with the submit
  share_token       TEXT,                            -- named lists only (D7.17)
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CONSTRAINT pk_favorite_lists PRIMARY KEY (id),
  CONSTRAINT uq_favorite_lists_id_gallery UNIQUE (id, gallery_id),
  CONSTRAINT uq_favorite_lists_share UNIQUE (share_token),
  CONSTRAINT fk_favorite_lists_visitor FOREIGN KEY (visitor_id, gallery_id) REFERENCES visitors (id, gallery_id),
  CONSTRAINT ck_favorite_lists_kind CHECK (kind IN ('favourites', 'rejected', 'named')),
  CONSTRAINT ck_favorite_lists_name CHECK ((kind = 'named') = (name IS NOT NULL) AND (name IS NULL OR length(name) BETWEEN 1 AND 40)),
  CONSTRAINT ck_favorite_lists_submit CHECK ((submitted_at IS NULL OR kind = 'favourites') AND submit_count >= 0 AND (note IS NULL OR length(note) <= 1000)),
  CONSTRAINT ck_favorite_lists_share CHECK (share_token IS NULL OR (kind = 'named' AND length(share_token) = 22))
);
-- One favourites and one rejected list per visitor (created at identify, D7.3).
CREATE UNIQUE INDEX uq_favorite_lists_system ON favorite_lists (visitor_id, kind) WHERE kind IN ('favourites', 'rejected');
-- The Proofing card, the lock check per gallery and the gallery purge.
CREATE INDEX ix_favorite_lists_gallery ON favorite_lists (gallery_id, kind, submitted_at);

CREATE TABLE favorites (
  list_id     TEXT NOT NULL,
  photo_id    TEXT NOT NULL,
  gallery_id  TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CONSTRAINT pk_favorites PRIMARY KEY (list_id, photo_id),
  CONSTRAINT fk_favorites_list FOREIGN KEY (list_id, gallery_id) REFERENCES favorite_lists (id, gallery_id),
  CONSTRAINT fk_favorites_photo FOREIGN KEY (photo_id, gallery_id) REFERENCES photos (id, gallery_id)
);
-- The photo purge (D7.12), the lock condition (D7.11) and the manager's heart badges (D7.19).
CREATE INDEX ix_favorites_photo ON favorites (photo_id);

CREATE TABLE retouch_requests (
  visitor_id  TEXT NOT NULL,
  photo_id    TEXT NOT NULL,
  kind        TEXT NOT NULL,                         -- lib/proofing/retouch.ts (D7.15)
  gallery_id  TEXT NOT NULL,
  done_at     TEXT,                                  -- Phase 8's checklist
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CONSTRAINT pk_retouch_requests PRIMARY KEY (visitor_id, photo_id, kind),
  CONSTRAINT fk_retouch_requests_visitor FOREIGN KEY (visitor_id, gallery_id) REFERENCES visitors (id, gallery_id),
  CONSTRAINT fk_retouch_requests_photo FOREIGN KEY (photo_id, gallery_id) REFERENCES photos (id, gallery_id),
  CONSTRAINT ck_retouch_requests_kind CHECK (length(kind) BETWEEN 1 AND 24 AND kind NOT GLOB '*[^a-z-]*')
);
CREATE INDEX ix_retouch_requests_photo ON retouch_requests (photo_id);

CREATE TABLE photo_comments (
  id          TEXT NOT NULL,
  gallery_id  TEXT NOT NULL,
  photo_id    TEXT NOT NULL,
  visitor_id  TEXT NOT NULL,                         -- the thread's visitor (D7.14)
  author      TEXT NOT NULL,                         -- visitor | studio
  body        TEXT NOT NULL,
  read_at     TEXT,                                  -- the studio read it (visitor notes only)
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CONSTRAINT pk_photo_comments PRIMARY KEY (id),
  CONSTRAINT fk_photo_comments_visitor FOREIGN KEY (visitor_id, gallery_id) REFERENCES visitors (id, gallery_id),
  CONSTRAINT fk_photo_comments_photo FOREIGN KEY (photo_id, gallery_id) REFERENCES photos (id, gallery_id),
  CONSTRAINT ck_photo_comments_author CHECK (author IN ('visitor', 'studio')),
  CONSTRAINT ck_photo_comments_body CHECK (length(body) BETWEEN 1 AND 1000),
  CONSTRAINT ck_photo_comments_read CHECK (read_at IS NULL OR author = 'visitor')
);
-- A thread, in order; the photo purge.
CREATE INDEX ix_photo_comments_photo ON photo_comments (photo_id, visitor_id, created_at);
-- The page state's thread markers, the per-visitor cap, the hourly digest.
CREATE INDEX ix_photo_comments_gallery ON photo_comments (gallery_id, visitor_id, created_at);
-- Unread badges in the manager.
CREATE INDEX ix_photo_comments_unread ON photo_comments (gallery_id, photo_id) WHERE author = 'visitor' AND read_at IS NULL;
```

- `uq_photos_id_gallery` adds one index entry per photo insert (≈ +1 row written per uploaded photo,
  ≈ +15% on Phase 5's ≈ 6 writes per photo). In return, no proofing row can point at a photo of
  another gallery, enforced by the schema.
- **No triggers.** `changes()` checks compare with 0 (AGENTS.md).
- Query modules (snake_case): `visitors`, `favorite_lists`, `favorites`, `retouch_requests`,
  `photo_comments`. Each has `types.ts`, reads, `write.ts` with `*Statement` builders, an `index.ts`
  barrel and a D1 test. **The edge statements** (the page state, the proof ops, the list view and the
  rate-limit hit) live in `public.ts` per table, import-free, and are imported by path (Phase 6 D6.6;
  `edge-graph` walks them). `rate_limits/public.ts` gains `hitRateLimitStatement` for the edge.

## Design

### Request flow

```
GET  /g/<slug>                      worker.ts (Phase 6) + when mp_ is valid for this gallery: the visitor's
                                    state statements join the first batch → view.proofing + view.me (D7.8)
GET  /g/<slug>?continue=<token>     + verify, Set-Cookie mp_ (M3, D7.16)
GET  /g/<slug>?list=<token>         + access first, then the read-only list view (M3, D7.17)
POST /g/<slug>/proof                worker.ts: same-origin → mp_ MAC → batch 1 [rate-limit hit, gallery by slug]
                                    → published, proofing on, access cookie → batch 2 [≤ 12 set-based statements]
                                    → { data: { applied, refused, counts } }                       (D7.5–D7.7)
POST /api/g/[slug]/visitor          Next: same-origin → IP counter → parse → Turnstile → gallery/access → daily cap
                                    → [visitor, favourites list, rejected list] → Set-Cookie mp_ → state   (D7.3)
POST /api/g/[slug]/visitor/forget   Next: clears mp_ (Max-Age=0)
POST /api/g/[slug]/selection/submit Next: requireVisitor → [submit UPDATE, proofing.submitted job if changes() > 0] → nudge
POST /api/g/[slug]/selection/reopen Next: requireVisitor → [reopen UPDATE]
GET  /api/g/[slug]/notes?photo_id=  Next: requireVisitor → this visitor's thread                             (M2)
POST /api/g/[slug]/notes            Next: requireVisitor → limits → [insert, proofing.notes digest job]     (M2)
POST /api/g/[slug]/lists, PATCH/DELETE …/lists/[listId], POST/DELETE …/lists/[listId]/share                 (M3)
POST /api/g/[slug]/continue         Next: requireVisitor → the continue link                               (M3)
```

`requireVisitor(req, slug)` (`lib/proofing/visitorRequest.ts`, Next only) runs same-origin → the `mp_`
MAC → the per-visitor rate rule of the route → the gallery by slug (published, proofing on) → the
`mg_` cookie of a password gallery. It returns `{ gallery, visitorId, settings }` or the error response
(403 cross-origin, 401 `NOT_IDENTIFIED` / `GALLERY_LOCKED`, 404, 429). The edge `POST /proof` runs the
same steps from `lib/edge/gallery/proof.ts` with the edge deps. The two share the pure parts: the
cookie verify in `access.ts` and the settings in `gallerySettings.ts`.

### Modules

```
migrations/0008_proofing.sql
apps/web/src/lib/db/queries/{visitors,favorite_lists,favorites,retouch_requests,photo_comments}/   types, reads, write, index, public.ts, test
apps/web/src/lib/db/queries/rate_limits/public.ts          hitRateLimitStatement (import-free, for the edge)
apps/web/src/lib/galleries/gallerySettings.ts              + proofing (D7.2), still import-free
apps/web/src/lib/galleries/photoDependents.ts              the builders registered; GALLERY_DEPENDENT_DELETES; PHOTO_LOCK_CONDITION;
                                                           photoChangeGuard's pre-check (D7.11, D7.12)
apps/web/src/lib/galleries/purge.ts, manager.ts            the gallery hook in the last batch; the lock condition on hide/delete
apps/web/src/lib/db/queries/photos/write.ts                bulkHideStatement / bulkDeleteStatement take an extra condition
apps/web/src/lib/edge/gallery/access.ts                    + the proof key (4th HKDF info), mp_ sign/verify, continue token
apps/web/src/lib/edge/gallery/proof.ts                     POST /g/<slug>/proof: steps, op parser, grouping into statements (pure + deps)
apps/web/src/lib/edge/gallery/proofOps.ts                  parseProofOps, groupOps (pure: ≤ 50 ops, ≤ 3 lists, ≤ 12 statements)
apps/web/src/lib/edge/gallery/handler.ts, view.ts          state statements in the first batch; view.proofing, view.me; filenames;
                                                           ?continue (M3); ?list view (M3)
apps/web/src/lib/edge/routes.ts                            galleryRoute: + POST /g/<slug>/proof
apps/web/src/app/g/[slug]/proof/route.ts                   development host (POST; 404 unless NEXTJS_ENV=development)
apps/web/src/lib/proofing/
  visitorRequest.ts   requireVisitor (Next, server-only)
  parseVisitorInput.ts, parseNoteInput.ts, parseListInput.ts   pure parsers (name rules of D3.15)
  identify.ts, selection.ts, notes.ts, lists.ts, continue.ts   the Next routes' work (server-only)
  retouch.ts          the kinds registry (pure, import-free: the edge parser checks kinds)
  state.ts            VisitorState type + rows → state (pure, import-free: the edge builds it)
  admin.ts            the manager's reads (badges, the Proofing card, the drawer), reply, delete, mark read
apps/web/src/app/api/g/[slug]/visitor/route.ts, visitor/forget/route.ts, selection/submit/route.ts,
  selection/reopen/route.ts, notes/route.ts, lists/route.ts, lists/[listId]/route.ts,
  lists/[listId]/share/route.ts, continue/route.ts
apps/web/src/app/api/admin/galleries/[id]/proofing/route.ts            GET the Proofing card
apps/web/src/app/api/admin/galleries/[id]/photos/[photoId]/proofing/route.ts, …/proofing/read/route.ts
apps/web/src/app/api/admin/galleries/[id]/notes/route.ts, notes/[noteId]/route.ts
apps/web/src/lib/email/templates/proofing.ts               proofing.submitted, proofing.notes (+ registry, views.ts sentences)
apps/web/src/lib/turnstile/verify.ts                       + action 'gallery-proof'
apps/web/src/components/gallery/proofing/                  ProofingStore, queue.ts (pure), HeartButton, IdentifyDialog, FavouritesBar,
                                                           SelectionReview, ApprovalButtons, ListPicker, RetouchChips, NotesThread,
                                                           ContinueLink, ShareListButton
apps/web/src/components/admin/galleries/                   ProofingSettingsCard, ProofingCard, PhotoProofingDrawer, badges in PhotoGrid,
                                                           the proofing fields in NewGalleryForm
packages/ui/progress.tsx                                   Progress (D7.21)
scripts/guards/visitor-routes-require-visitor.test.ts      D7.5
```

- **`edge-graph`** must reach `proof.ts`, `proofOps.ts`, `state.ts`, `retouch.ts` and the new
  `public.ts` builders, and must refuse `lib/proofing/visitorRequest.ts` (`server-only`). Its walk
  assertions list the new files.
- **`relay-graph`** reaches `photoDependents.ts`, which now imports the proofing `public.ts`
  builders, and the email templates' `load`. Both stay relay-safe.

### The client

- **States of the heart:** not identified, or identified without what D7.23 now asks → the click opens `IdentifyDialog` (its fields follow `settings.identify`), and the heart is queued
  and applied after it succeeds (cancel drops it). Identified → optimistic toggle + queue. Locked
  (submitted) → the heart is disabled with "Your selection is submitted — *Make a change* to edit it".
  Proofing off or a preview → no heart (preview: a read-only banner).
- **FavouritesBar:**
  - With a number: "Choose your favourites — 12 of 50 included" + `Progress` + *Review & submit*.
  - Without one: "12 favourites" + *Review & submit*.
  - Phones: a fixed bottom bar ("12 of 50") over the bottom nav (Gallery, Favourites; Download comes in
    Phase 9), with safe-area padding.
- **SelectionReview** (`#selection`, ClientSelection mockup):
  - A square grid of the selected photos, each with *Remove* (Undo toast for 6 s, the mockup's dark
    pill: `bg-ink text-inverse` inside the studio-themed card is out, use `scrim` per Phase 6's rule).
  - The summary card: count against included, the `Progress`, status text ("Perfect — exactly your 50",
    "8 more included photos available", "2 over the 50 included"), an optional note (`Textarea`, 16 px
    on phones), and *Submit 48 photos*. Submit first flushes the queue.
  - Submitted → "Sent to <studio>", "<n> photos are on their way. You can still make a change.", and
    *Make a change*.
  - Approval mode: three counts and tabs Approved / Rejected / Undecided.
- **Lightbox panel** (ClientLightbox mockup): the heart (or approve/reject), *Add to list* checkboxes
  (M3), *Ask for a retouch* chips (M2, hidden when `retouch` is off), and *Notes for <studio>* (M2,
  hidden when `notes` is off): the thread, a text field and *Send*. On phones the panel is a sheet
  under the photo.
- **Messages:** refused ops roll back with one line each: "Some photos are no longer in the gallery",
  "Your selection is submitted", "A list holds up to 2,000 photos". 401 `GALLERY_LOCKED` → reload (the
  gate). 401 `NOT_IDENTIFIED` (cookie gone) → `IdentifyDialog`.

### The studio side (M1 unless noted)

- **New gallery** gains a *Client proofing* section:
  - *Let your client choose favourites* (`Toggle`; default on for Selection, off for Sharing).
  - *How they choose* (`Segmented`: Hearts / Approve or reject (M3)).
  - *Photos included* (number, blank = no number).
  - *Notes on photos* and *Retouch requests* (M2 toggles, default on).
  - *Show filenames*.

  The same fields are in a *Client proofing* card on the manager's *Settings* tab (PATCH `settings`
  merge; the edit bumps `content_version`, so the cached photo JSON picks up filenames). Phase 4 M2's
  Settings → Galleries defaults gain these fields when that screen is built (a note for p04).
- **Photo grid badges** (D7.19): ♥ n, a note dot (filled = unread), a retouch mark. **Photo drawer**
  (M2): who hearted it, each visitor's retouch kinds and thread, a reply box, *Delete* on each note.
  Opening it marks visitor notes read.
- **Proofing card** (D7.19): one row per visitor. A gallery with submitted selections shows "2
  submitted selections" in the delete card's warning (they are deleted with the gallery).

### Errors and limits

| Case | Answer |
| --- | --- |
| proofing off, draft, deleted, unpublished, unknown slug | 404 (edge JSON `NOT_FOUND`; Next `notFoundError`) |
| password gallery without a valid `mg_` | 401 `GALLERY_LOCKED` (the client reloads to the gate) |
| no or bad `mp_` cookie on a write | 401 `NOT_IDENTIFIED` |
| cross-origin | 403 |
| > 50 ops, > 3 named lists, > 8 KB, a bad op | 400 `INVALID_PARAMS` (nothing written) |
| rate limits (per visitor) | proof flushes 120 / 10 min; notes 30 / 10 min; lists 30 / hour; submit+reopen 20 / hour → 429 with `Retry-After` |
| identify | 20 / hour per IP (/64), 500 / day per gallery → 429 |
| a photo hidden or deleted since the page loaded | the op is refused `photo`, nothing else fails |
| a submitted selection | heart, verdict and retouch ops refused `locked`; named lists and notes still work |
| D1 error | 503 `GALLERY_UNAVAILABLE` (edge) / 500 envelope (Next); the client keeps the queue and retries |
| `SETTINGS_ENCRYPTION_KEY` missing | proofing hidden (no `mp_` can be minted or checked), logged `gallery_key_missing` once |

## Workstreams

### A. Foundations

- **T7.1** Migration `0008_proofing.sql`; the five query modules with their `public.ts` builders and D1
  tests; `rate_limits/public.ts`.
- **T7.2** The Phase 5 hooks: the three `PHOTO_DEPENDENT_DELETES` builders, `GALLERY_DEPENDENT_DELETES`
  in `gallery.purge`'s last batch, `PHOTO_LOCK_CONDITION` on hide/delete, and `photoChangeGuard`'s
  pre-check (D7.11, D7.12). Also `settings.proofing` in `gallerySettings.ts` (D7.2).

### B. Identity and the hot path

- **T7.3** The proof key and `mp_` (`access.ts`), `requireVisitor`, the identify and forget routes
  (Turnstile action `gallery-proof`), guard `visitor-routes-require-visitor`, `parseVisitorInput` (the
  name rules).
- **T7.4** `POST /g/<slug>/proof` in `worker.ts` (`routes.ts`, `proof.ts`, `proofOps.ts`), the
  development host, the state statements and `view.proofing`/`view.me` in the handler, filenames in the
  cached tuple. S7.1.

### C. The selection (M1)

- **T7.5** Client: `ProofingStore` and `queue.ts`, `HeartButton` (grid + lightbox, `F`),
  `IdentifyDialog`, `FavouritesBar`, `SelectionReview`, the mobile bar and bottom nav. After Phase 6
  T6.5–T6.7.
- **T7.6** Submit and reopen routes, the `proofing.submitted` template (`load`, `views.ts` sentences),
  the nudge.
- **T7.7** `Progress` in `packages/ui` (+ `/admin/design` section, `primitives.test.tsx`), and
  `UploadPanel` switched to it.
  - *Built (2026-11-27, lane C):* `packages/ui/progress.tsx` (`Progress`, `progressValueText`). The
    default value text is "12 of 50" ("53 of 50, 3 over"); a caller passes its own ("… included").
    `aria-valuenow` is clamped to 0…max (ARIA), the value text carries the real count. A max that is
    missing, zero, negative or NaN renders nothing. The track is `line`, not `wash`: `wash` is a
    gallery's own surface. `UploadPanel` passes `max={100}` and "50%". The design page has a live
    section (−5/+5, *Go over*). For commit 4: `alert` is the studio's orange in every gallery theme
    (gallery.mjs *unused*), so check the over-max fill against the dark gallery's track.
- **T7.8** Studio: proofing fields in New gallery and the *Client proofing* settings card; grid heart
  badges; the *Proofing* card; the delete card's warning.
  - *Built (2026-11-27, lane C):* M1's fields only: the switch (`enabled` stays null, by purpose,
    until it is flipped), *Photos included* (blank = none), *Show filenames* and D7.23's *Ask visitors
    who they are* (`IDENTIFY` in `choices.ts`). *How they choose* (M3) and the notes and retouch switches
    (M2) come with their features. `ProofingFields` is shared by New gallery (and its draft) and the
    manager's `ProofingSettingsCard` (one Save: PATCH `{ proofing, identify }`, merged by `json_patch`;
    null clears a field to its default; the content version moves). Settings → Galleries gains only the
    `identify` default; the other proofing defaults wait for a need. Reads: `favorite_lists/read.ts`
    (`listVisitorSelections`: visitors-driven, in `listGalleryVisitors`' order, counting ready visible
    photos; `countSubmittedSelections`, capped at 1000) and `favorites/read.ts` `countPageHearts` (4
    parameters). `lib/proofing/admin.ts` merges them for `GET /api/admin/galleries/[id]/proofing`
    (`ProofingCard`); `lib/proofing/label.ts` is the pure `visitorLabel`. `galleryView` carries
    `submittedSelections` for `DeleteGalleryCard`. Badges: hearts only; the note dot and retouch mark
    (D7.19) come with M2.

### D. Notes and retouch (M2)

- **T7.9** Notes: the routes (visitor and admin), `NotesThread`, the photo drawer with reply/delete/mark
  read, note badges, the `proofing.notes` digest.
  - *Built (2026-11-30, lane C):* Visitor: `GET`/`POST /api/g/[slug]/notes` through `requireVisitor`
    (`threads` 120/10 min for reads, `notes` 30/10 min for writes) then `galleryNotesRule` (1000 a day
    per gallery, `limits.ts`); `lib/proofing/notes.ts`. Notes off → 404. A thread is the visitor's own
    notes and the studio's replies to them (≤ 100, the most recent). The insert carries its invariants
    (a ready, visible photo; < 200 notes per visitor, a bounded count): 0 changes → `PHOTO_UNAVAILABLE`
    404 or `NOTES_LIMIT` 409. `parseNoteInput.ts`: NFC, line breaks kept, other control/format/bidi
    characters dropped, 1–1000 characters (code points, as SQLite counts). The digest joins the note's
    batch when mail is set up: `proofing.notes`, deduped `proofing.notes:<galleryId>:<UTC hour>`,
    `runAfter` +15 min, no nudge (the relay's cron). A dedupe key cannot take a `when`, so a refused
    note may still queue it; `load` then counts nothing and ends `NO_NEW_NOTES` (permanent). The email
    says how many notes from how many people, never a text or a name. Studio: reply (`POST …/notes`),
    delete (`DELETE …/notes/[noteId]`), each with its audit row (ids only) in one batch;
    `GET …/photos/[photoId]/proofing` (the drawer: everyone who hearted the photo or wrote on it, each
    thread) and `POST …/proofing/read` (`{ marked }`). `ManagerPhoto.notes` (`unread`/`read`/`none`,
    `listPageNoteStates`, 4 parameters). UI: *Notes on photos* in `ProofingFields` (and the draft);
    the grid's badge (♥ n, a note mark with a dot while unread) is a button, outside the checkbox's
    label, that opens `PhotoProofingDrawer` (`@repo/ui/dialog` drawer; marks read on open; a reply
    or a delete redraws the badges on close; delete asks first). `components/gallery/proofing/NotesThread`
    is prop-driven (notes in, `onSend` out, text only). In the lightbox, a *Notes* toggle in the header
    opens `NotesPanel` (beside the photo from `sm`, under it on a phone; it follows the photo shown):
    through `ProofingStore` (`notesShown`, `canWriteNotes`, `askIdentify`, `loadThread`, `addNote`), the
    thread loaded on open; someone not yet identified gets the identify dialog first. Keys typed into a
    field no longer move or favourite the photo.
    Tests: the visitor and admin routes, the template, `photo_comments.test.ts`, `parseNoteInput`, the
    thread, drawer and badge. A route test's cross-origin case sends `sec-fetch-site: cross-site`:
    `isSameOrigin` trusts that header first and the harness sets it to same-origin.
- **T7.10** Retouch: `retouch.ts`, the proof op, `RetouchChips`, retouch badges and the drawer list.

### E. Lists, sharing, approval (M3)

- **T7.11** Named lists: the routes, `ListPicker`, list tabs in the review, the list op.
- **T7.12** *Share list* (token, the `?list=` view in `worker.ts`) and *Continue on another device* (the
  token, `?continue=` in `worker.ts`).
- **T7.13** Approval mode: the verdict op, `ApprovalButtons`, `A`/`X`/`0`, the review's three counts,
  filenames under photos, the New gallery mode switch.

### F. Docs (each in its commit)

- Commit 1: `architecture.md` → Data (the proofing tables, the photo and gallery hooks).
- Commit 2: **AGENTS.md (needs lane A's approval)**:
  - *API routes* — the visitor-write exception (D7.5), proposed text: "Visitor proofing writes
    (`app/api/g/**` except `access` and `visitor`, and `worker.ts`'s `POST /g/<slug>/proof`) are
    authenticated by the signed per-gallery `mp_` cookie that only the Turnstile-checked `visitor`
    route mints; they verify same-origin, the cookie, the gallery's access and a rate limit before any
    write. Guard: `visitor-routes-require-visitor`".
  - *Where to look* — a `lib/proofing/` row.
  - *Guards* — the new guard.

  Also `architecture.md` → *Client galleries* (the `mp_` cookie, its key, the proof path).
- Commit 4: `recipes.md` → *An email template* (`proofing.ts` as a second `load` model, ids only in
  `params`).
- Commit 8: the index (Phase 7 row and status, data model row, open question 1 answered, *Architecture
  in brief*: `worker.ts` also answers the proof writes); the notes for p08, p09 and p11 (*For other
  plans*).

## Tests

| Test | What |
| --- | --- |
| `queries/*/…test.ts` (D1) | every CHECK refuses its bad row; `uq_favorite_lists_system` (a second favourites list refused); a favourite of another gallery's photo refused by `fk_favorites_photo` (composite); a list of another gallery refused; `uq_photos_id_gallery` created; the page-state statements return only this visitor's rows and only ready, visible photos; the list view by token; query plans use `ix_favorites_photo`, `ix_photo_comments_photo`, `ix_photo_comments_unread` |
| `edge/gallery/proofOps.test.ts` | table: parse (shapes, ≤ 50 ops, ≤ 8 KB, unknown op, a retouch kind not in the registry → 400); grouping: last op wins per (op, photo, target), ≤ 3 named lists, **every group ≤ 12 statements and every statement ≤ 100 parameters** (S7.1); approve/reject produce the insert/delete pair |
| `edge/gallery/proof.test.ts` (D1, handler deps) | the order: cross-origin → 403 before any read; bad `mp_` → 401; the rate limit counted before the write batch; draft/unpublished/off → 404; password without `mg_` → 401; a heart on a hidden, deleted or foreign photo → `refused: photo`; a submitted list → `locked` (and retouch too), a named list still applies; the 2,000 cap → `cap`; a retried flush changes nothing (idempotent); the response's counts; the development host answers 404 outside development |
| `edge/gallery/handler.test.ts` (additions) | with a valid `mp_`: `me` in the injected JSON (lists, memberships, retouch), not in the cache entry (the cached `Response` body has no `me`); an `mp_` of another gallery ignored; filenames in the tuple only with `filenames` on, and a settings change misses the cache; `?continue=` valid → `Set-Cookie mp_`, expired/foreign → ignored; `?list=` → the list view, a password gallery without `mg_` → the gate first, a revoked token → 404 |
| `edge/gallery/access.test.ts` (additions) | `mp_` valid / tampered / for another gallery; the proof key differs from the other three; an access, preview or visitor MAC never verifies as `mp_` or continue, and back |
| `api/g/[slug]/visitor/route.test.ts` | the order (cross-origin → IP counter → parse → Turnstile mocked → gallery → cap) with nothing written before Turnstile passes; the name stripped of bidi/control characters, 61 characters refused; the email optional; the batch creates one visitor and two lists; the cookie's attributes (`Path=/`, `HttpOnly`, `SameSite=Lax`); the daily gallery cap; a draft → 404; a password gallery without `mg_` → 401 |
| `api/g/[slug]/selection/*.test.ts` | submit: empty → 400; the job queued once (`changes() > 0`), not queued when mail is not configured, a second submit → no second job; reopen clears the lock, then a resubmit queues again; the lock blocks hearts (through the edge handler) |
| `api/g/[slug]/notes`, `lists`, `continue` route tests | `requireVisitor`'s errors; notes off → 404; limits; a thread holds only this visitor's notes and the studio's replies to them; the digest job deduped per hour; lists ≤ 10, rename/delete only own lists; share token set and cleared; continue link round trip through the handler |
| admin routes | 401/403 without admin; reply and delete audited with ids only; mark read; the Proofing card's counts equal the state; badges for a page bounded by set and `sort_key` range |
| `lib/galleries` (D7.11, D7.12) | `bulkPhotos` hide/delete of a photo in a submitted selection → 409 with the count; **a submit landing after the pre-check still leaves the photo untouched** (the condition in the statement); move and show allowed; `media.purge` and `gallery.purge` delete favourites, retouch and notes of purged photos, then lists and visitors, and the gallery row goes; a restore before the last batch leaves visitors in place |
| `email/templates/proofing.test.ts` | render: the name never in the subject; the note escaped; "(of 50 included)", "2 over", no number; `load`: reopened → permanent `SELECTION_REOPENED`, gallery gone → `GALLERY_GONE`; the digest without note text; through `runDueJobs` with `memoryMailer` |
| `gallerySettings.test.ts` (additions) | `proofing` defaults; `enabled: null` by purpose; each invalid field → its default and named in `invalid`; `included` bounds |
| `packages/ui/progress` | ARIA values and text; over the maximum → alert tone and full bar; no `max` → nothing rendered |
| component tests | heart queue (coalescing, flush at 800 ms and at 50, `keepalive` on hide, retry and rollback of refused ops); identify dialog (Turnstile prop-only, cancel drops the queued heart); favourites bar texts; review (remove, undo before and after the flush, submit flushes first, submitted state, reopen); lightbox `F`; approval keys; notes thread renders text, never HTML; locked state disables hearts |
| guards | `visitor-routes-require-visitor` (self-test on a good and a bad route; scans something); `edge-graph` reaches the new edge modules and refuses `visitorRequest.ts`; `relay-graph` with the new `photoDependents.ts` imports and templates; `every-route-wrapped` covers the new routes |

## Risks and edge cases

- **A shared device**: two people on one browser share a selection (one `mp_`). *Not you?* clears the
  cookie and asks for a name again; the old selection stays in the studio's list.
- **A leaked `mp_` or continue link** can change that visitor's selection (not others'), until it
  expires (continue: 7 days) or the visitor is deleted with the gallery. There is no revocation in
  Phase 7. The cookie is `HttpOnly`, and the continue link warns.
- **Turnstile once per visitor**: a scripted visitor that solved it once can write up to its caps
  (D7.10) and rate limits. The rows are bounded per visitor and per gallery a day (identify cap).
- **Write budget**: ≈ 2,000 rows a busy client. Fifty such clients a day reach the free 100k. The
  dashboard (Phase 11) should show D1 usage; the batching (D7.6) is the main lever.
- **A photo hidden while hearted**: it disappears from the client's count and review (the state joins
  on visible photos). The favourite row stays, so unhiding brings it back. A photo deleted while hearted
  in an unlocked list is removed by the purge.
- **Reopen after the photographer started editing**: the client can change a submitted selection until
  Phase 8 delivers. Phase 8 decides whether the studio can lock a selection against reopening (a note
  for p08).
- **Clock and order**: ops carry no timestamps. The server applies a flush as one batch, and two tabs
  converge on the last flush (set semantics).
- **The page state grows with the selection**: ≈ 40 bytes a favourite (a UUID). 2,000 favourites is
  ≈ 80 KB before gzip, injected inline. Acceptable at the cap, and typical selections are 50–300.
- **CPU of the Next visitor routes** (identify, submit, notes) is est. 6–10 ms. S7.3 watches it; the
  fallback is moving them to `worker.ts` (the statements are already builders).

## Verification

1. `npm run verify`; `npm run build:worker` (the proof route bundled; S7.1 recorded).
2. **Local** (`npm run dev` and `npm run preview`, relay + Mailpit):
   - A selection gallery with 50 included. Heart 3 photos: the name dialog with Turnstile. Heart 20
     more quickly: the network panel shows ≤ 3 flushes. Reload: the hearts are kept.
   - Hide a hearted photo in the manager: the count drops on reload.
   - Review: remove 2 with undo, submit with a note. Mailpit receives `proofing.submitted`, the name
     is not in the subject, and the note is escaped. The hearts lock.
   - The manager's *Delete* of a selected photo → 409. *Make a change* → hearts work. Resubmit → a
     second email.
   - A password gallery: change the password → proof writes answer 401 until the new password is
     entered, then the selection is intact.
   - *New link* → the selection is kept.
   - Delete and purge the gallery (Phase 5's runbook) → the proofing rows are gone.
3. **M2:** a note from the client → one digest email within ~15 min for three notes. The studio's
   reply shows in the client's thread. A second visitor does not see it. Retouch chips lock with the
   submit. Badges and unread dots in the manager.
4. **M3:** a named list, shared: the link opens the list (after the password); *Stop sharing* → 404.
   The continue link on a second browser shows the same selection. Approval mode: `A`/`X`, three counts,
   filenames shown.
5. **Devices** (as Phase 6 Verification 3): desktop Chrome, Firefox and Safari, and an iPhone and an
   Android phone:
   - The heart's touch target is ≥ 44 px, and the bottom bar sits above the home indicator.
   - The keyboard alone works: Tab to a heart, Space, `F` in the lightbox.
   - The screen reader announces "Favourite photo 12, pressed" and the progress value.
   - The gallery bundle size grows ≤ 25 KB gzip (recorded).
6. **Production** (the owner deploys): S7.2 and S7.3 from the tail; record the numbers here.

## Commits

| # | Commit | Tasks | Extra gate |
| --- | --- | --- | --- |
| 1 | `feat(proofing): the proofing tables and the photo and gallery hooks` | T7.1, T7.2 | purge tests with proofing rows |
| 2 | `feat(proofing): visitor identity and the proof writes in worker.ts` | T7.3, T7.4 | S7.1; AGENTS.md amendment approved |
| 3 | `feat(ui): the Progress primitive` | T7.7 | `/admin/design` at 360 and 1440 px |
| 4 | `feat(gallery): hearts, the favourites bar, review and submit` | T7.5, T7.6 | after Phase 6 T6.5–T6.7; Verification 2 |
| 5 | `feat(galleries): proofing settings, badges and the Proofing card` | T7.8 | Verification 2 (studio side) |
| 6 | `feat(proofing): notes and retouch requests` | T7.9, T7.10 | Verification 3 |
| 7 | `feat(proofing): named lists, shared lists, continue link and approval mode` | T7.11–T7.13 | Verification 4 |
| 8 | `docs: Phase 7 done` | docs | Verification 5; 6 once deployed |

Milestones:

- **M1** = commits 1–5 (+ the commit 8 docs for M1). Commits 1–3 can start before Phase 6 T6.5;
  commit 4 cannot.
- **M2** = commit 6. Phase 8 starts after M2.
- **M3** = commit 7, parallel with Phase 8 if needed.

## Built notes

**Commit 1 (T7.1, T7.2), lane A, 2026-11-27.**
- Migration `0008_proofing.sql` as planned, with `visitors.name` nullable (D7.23).
- The five query modules have `types.ts`, `write.ts` and `index.ts`. Reads exist where commit 1 needs them:
  - `visitors/read.ts`: `getVisitor`, `listGalleryVisitors` and `countVisitorsSince`, all with *Guest N*;
  - `favorites/read.ts`: `countLockedPhotos`.
- **Every edge `public.ts` of these modules is lane B's** (commit 2: page state, proof ops over `json_each`). `rate_limits/public.ts` holds `hitRateLimitStatement`, and `write.ts` re-exports it.
- **The dependent deletes have no extra parameter.** Each deletes only while its photo is purgeable (`photos/purgeable.ts`: deleted, or its gallery deleted). The condition is correlated on the row, so it costs no parameter. A restore racing a purge keeps the photo's proofing rows too.
- **`GALLERY_DEPENDENT_DELETES`** take `{ galleryId, purgeBefore }`.
- **`photoChangeGuard(ids, action, opts)`** runs the pre-check. `bulkHideStatement` and `bulkDeleteStatement` take an `unless` condition, `PHOTO_LOCK_CONDITION`.
- `settings.proofing`, `settings.identify` and `proofingOn()` are in `gallerySettings.ts`. New galleries store the defaults until T7.8 adds the fields.
- The test helper is `makeVisitor` in `lib/testing/galleryHarness.ts`.

**Commit 2 (T7.3, T7.4), lane B, 2026-11-27.**
- **`mp_` and the proof key** are in `access.ts`: a fourth HKDF info, `signProofCookie` and `verifyProofCookie`. The visitor id is a lower-case UUID, and the full gallery id is in the MAC. Tests cover a valid, tampered and foreign cookie, and that no MAC of another kind verifies as `mp_` or the other way round.
- **Deviation from D7.5's order: the gallery is read before the `mp_` MAC.** The MAC binds the full gallery id (D7.4), and the request only carries the slug. Nothing is counted or written before the cookie verifies:
  - **The edge (`proof.ts`):** same-origin → an `mp_` cookie at all (no D1) → the gallery → the MAC → `mg_` → the body (read with a bound) → the rate limit (counted) → the write batch. That is three D1 round trips; waiting costs no CPU.
  - **`requireVisitor`:** same-origin → the gallery → the MAC → `mg_` → the rate rule.
  - The approved AGENTS.md wording ("before any write") holds as written.
- **Identify** (`POST /api/g/[slug]/visitor`) reads the gallery **before** parsing the body, because what is asked is its `settings.identify` (D7.23). The IP counter still comes first, and Turnstile still runs before any write.
  - The `either` box arrives as `contact`.
  - A bad email is 400 `INVALID_EMAIL` in every mode (D7.23 named it for `either`); anything else is `INVALID_PARAMS`.
  - The daily cap is a bounded read (`countVisitorsSince`) before the batch. It is a soft cap: a race may overshoot it by a few.
  - `PATCH` (asked again) goes through `requireVisitor` with its own rule, `identity` (20 an hour).
  - `visitor/forget` is exempt from the guard (lane A agreed): it only clears the cookie, after same-origin.
- **Rate rules** live in the import-free `lib/proofing/limits.ts`: proof 120/10 min, identity 20/h, selection 20/h, notes 30/10 min, lists 30/h. Buckets are named `proofing:<action>:<visitor id>`. `visitorWindowStart` is pinned equal to `windowStart`.
- **A flush is one batch of ≤ 11 statements**, the reads followed by one set-based statement per group over `json_each(?)` (≤ 7 parameters each; S7.1 is tested on D1 with 49 mixed ops):
  - **Reads first:** the asked photos, and the visitor's lists with lock and size.
  - **Writes:** the favourites in (hearts on, approve), the rejected in, the favourites out, the rejected out, named lists on, named lists off, retouch on, retouch off.
  - **Last:** the counts.
- **The refusals are named from the first reads, not from `changes`** (a refinement of D7.7). The reads, the writes' SQL predicates and the JS predicates are the same, and they run in one transaction, so a refusal says exactly what was skipped, and no follow-up read is needed. The reasons:
  - **`off`:** the mode does not offer it (hearts in approval mode, verdicts in favourites mode), retouch is off, or a named list is not this visitor's.
  - **`cap`:** the whole group is refused when the list's size plus the ids asked could pass 2,000, even when some ids are already in the list.
  - A verdict is two statements. When its insert is refused (a hidden photo, or the cap), its delete half still applies. Both cases are edge cases the client never shows.
- **The page state** (D7.8) joins the FIRST batch by slug and the unverified ids of the request's well-formed `mp_` cookies (≤ 20). After the MAC check, only the right visitor's rows are kept (`lib/proofing/state.ts`).
  - The state goes into `view.me` and is never written to the cache (tested).
  - `view.proofing` carries the settings and `identify`. It is `readOnly` on a draft preview, and null when proofing is off or the gallery keys are missing.
  - `/data` and pages without an `mp_` cookie read no state.
- **Filenames**: `publicPhotosStatement(…, withFilenames)` selects `p.filename` only when proofing is on and `filenames` is set (else NULL). The tuple then gains a 7th element. A settings change bumps `content_version`, so the cache key changes (tested).
- **Other files:**
  - `retouch.ts`, the kinds registry, is here (T7.10's chips and badges come later), because the parser checks kinds.
  - The Turnstile action `gallery-proof` is added on the server and in the client's `TurnstileAction`.
  - The development host is `app/g/[slug]/proof/route.ts`.
  - `edge-graph` names the new edge files, and checks that `visitorRequest.ts` is not reached and would be refused.
- **Docs:** AGENTS.md has the visitor-write exception (approved wording), the *Proof writes* edge rule, a `lib/proofing/` row and the guard. architecture.md has *Proofing: who you are and the proof writes*.
- **S7.1's bundle size, 2026-12-02 (lane A): over the bound.** measured by bundling `worker.ts` alone with esbuild (OpenNext external, unminified, like wrangler's output) at the commit and at its parent: the edge code grew
  **27,346 bytes** (66,071 → 93,417; 6.2 KB gzipped) against < 20 KB. All of it is our own code: `proof.ts` 9.5 KB,
  `proofOps.ts` 3.5 KB, `favorites/public.ts` 3.5 KB, `state.ts` 1.8 KB, the other public builders and limits.
  No dependency came in. `npm run build:worker` passes; the whole Worker is 8,991.83 KiB (1,890.85 KiB gzipped,
  of the free plan's 3 MiB). **The owner accepted the overrun (2026-12-02)**: the bound was a guard against a dependency slipping
  into the edge path, which did not happen.

**Commit 4 (T7.5, T7.6), lane B, 2026-11-30.**
- **Submit and reopen** (`lib/proofing/selection.ts`, `app/api/g/[slug]/selection/{submit,reopen}/route.ts`), both after `requireVisitor` with the `selection` rule (20 an hour). Both answer `{ data: { selection, count } }`, `no-store`.
  - **Submit** is ONE batch: `submitSelectionStatement` locks the favourites list only while it is open and holds a visible photo. The `proofing.submitted` job joins the batch only when mail is configured, with `when: changes() > 0`, so a lost race writes no email. Then `nudgeRelay()`.
  - **Before the batch:** the note (NFC, no control or bidi character, line breaks kept, ≤ 1000) and D7.23's re-check of what the gallery now asks, which fails with 409 `IDENTITY_REQUIRED`. Hearts do not re-check.
  - **Other answers:** an empty selection is 400 `EMPTY_SELECTION`. Already submitted is 200 with the state, so a retry is harmless. A visitor row that is gone is 401 `NOT_IDENTIFIED`.
  - **Reopen** unlocks and sends nothing; the next submit emails again (`submit_count` counts them).
- **`proofing.submitted`** (`lib/email/templates/proofing.ts`), the second `load` model (recipes.md):
  - **Params:** `{ galleryId, listId }` only. `load` reads the gallery (deleted → `GALLERY_GONE`) and the list. A list that is no longer submitted is a permanent `SELECTION_REOPENED`, with its sentence in `views.ts`.
  - **The label** is the name, else the email, else *Guest N* (`lib/proofing/label.ts`). `load` also reads the visible count, the number included and the note.
  - **The words:** "Maria submitted 48 photos (of 50 included)." Over the number: "…: 2 over the 50 included". The subject is "<title> — a selection was submitted", with no name in it. The note is escaped text. *Open the gallery* links to the manager, only when the website address is set.
- **The client** (`components/gallery/proofing/`):
  - **`queue.ts`** is pure. The last op per target wins, and an op that restores the confirmed state is dropped.
  - **`ProofingStore`** (`store.ts`, read with `useSyncExternalStore`):
    - Hearts are optimistic.
    - **Flushes:** 800 ms after the last change, at once at 50 queued changes, and on `visibilitychange` with `keepalive`.
    - **Failures:** a failed flush keeps the hearts and retries after 1, 5 and 15 s, then shows "not saved" with *Try again*. Refused ops roll back, with one line per reason.
    - **401 answers:** `GALLERY_LOCKED` reloads the page (the gate). `NOT_IDENTIFIED` opens the dialog.
    - **The first heart** without an identity (or without what D7.23 now asks) opens `IdentifyDialog` and is applied after it succeeds; cancel drops it.
    - Submit flushes first.
  - **Components:** `HeartButton` on grid tiles (PhotoGrid's new `overlay` slot) and in the lightbox header (`favourite` slot, the `F` key). `FavouritesBar` has a banner from `sm` up, with *Not you?*, and a fixed phone bar with the safe-area inset. `SelectionReview` is the `#selection` view (`photoHash.ts`). While it is open, it loads the sets' further pages until every selected photo is known.
- **Deviations:**
  - The heart's name follows the tile's: "Favourite photo 12 of 50", plus pressed.
  - **No Gallery/Favourites bottom nav on phones.** The phone bar's *Review* is the favourites destination, and Back returns to the grid. The nav comes with Phase 9's Download, its third item.
  - **Not here, by milestone:** approval mode's review (M3) and the lightbox panel's lists, retouch and notes (M2, M3). Approval mode and a preview show no hearts; a preview shows a read-only note.
- **A fix outside proofing:** in `packages/ui/dialog.tsx`, a `Dialog` MOUNTED open closed itself at once under StrictMode (`next dev`).
  - Browsers fire `close` as a queued task, so the "we closed it" flag was already cleared when the double effect's event arrived. The owner heard a close.
  - The lightbox on master had it too: a tile did not open in `next dev`.
  - The flag now stays set until its own event arrives. Two tests with a queued `close` (the jsdom polyfill fires it synchronously) fail before the fix.
- **Tests:** `store.test.ts` (the queue and the store, with fake timers and a scripted fetch), `proofing.test.tsx` (the components), the submit route (9), `proofing.test.ts` (the template, 17). Three existing tamper tests flipped the last base64url character, whose low bits a decoder ignores, so they failed at random. They now flip a middle one.
- **Verification 2, locally** (`next dev`, Chromium, a protected gallery of 24 photos with 20 included), 2026-11-30:
  - **1440 px:**
    - The first heart opened the name dialog (Turnstile test key). Six hearts went in 2 flushes, and a reload kept them.
    - The review removed a photo with Undo, then removed another.
    - **Submit with a note:** the job holds ids only. The hearts locked.
    - **The lightbox:** `F` toggled the heart, the arrows moved, Esc closed it.
  - **360 px, touch:**
    - The heart's hit area is 44 px. The bar sits at the bottom, with no horizontal scroll. Hearts are disabled while submitted.
    - *Make a change* reopened the selection, and hearts worked again. A second submit queued a second email (`submit_count` 2).
  - **`Progress` over the number in the dark theme** (T7.7's note): the bar is full, so the `alert` fill sits on the dark surface at 3.70:1 (≥ 3:1 for graphics), and the text says how many over.
  - **Not run here:**
    - The relay and Mailpit (port 8790 is another lane's): the email's render is covered by tests.
    - `npm run preview`.
    - The studio-side steps (hide, delete → 409, password change, *New link*, purge), which are lane C's commit 5 and the shared Verification 2.

**T7.10, retouch requests (lane C, 2026-12-02).** The registry (`retouch.ts`) and the edge op (insert, delete, `locked`, `off`) were already built in commit 2; this adds the client and the studio sides.
- **Client:** `ProofingStore` gains `retouch` (optimistic keys `photo|kind`, from the page's `me.retouch`) and `toggleRetouch`.
  - The chips ride the hearts' queue and batch: an undo before the flush sends nothing.
  - A refused chip (`locked`, `off`, `photo`) or a 400 rolls back; the heart and chip rollback is one helper.
  - Someone not yet identified is asked first; the chip is applied once they answer.
  - Locked with a submitted selection. `retouchShown` = the switch on and not a preview.
- **`RetouchChips`** (`@repo/ui/chip`, `aria-pressed`): the five kinds for the photo shown, disabled with the reason while submitted. They sit in the lightbox's side panel above the notes. The panel's toggle reads *Notes*, *Retouch* or *Retouch & notes* (`Lightbox`'s new `notesLabel`).
- **Studio:**
  - a *Retouch requests* switch in `ProofingFields` (`ProofingValue.retouch`; New gallery's draft keeps it; default on);
  - the grid's retouch mark (a wand icon and n, the number of distinct kinds: `retouch_requests/read.ts` `listPageRetouchCounts`, bounded by the page's sort keys like the hearts), and a retouch-only photo gets the drawer button too;
  - the drawer lists each visitor's kinds as pills ("Asked for …", `retouchLabel`, *Other* for a kind no longer listed). `listPhotoVisitors` now also brings visitors who only asked for a retouch (`ix_retouch_requests_photo`).
- **Tests:**
  - the store (6: the batch, undo, a refusal and a 400, identify first, locked, off and preview, *Not you?*);
  - the chips through `GalleryApp` (4: the saved chip pressed, ops sent, locked, the toggle's name);
  - the drawer route (each visitor's kinds, a retouch-only visitor, *Other*) and the grid's counts;
  - the studio components (the mark, the pills, the switch in the PATCH and the create body).

**T7.13 approval mode, lane B, 2026-12-02.**
- **The edge needed nothing new:** the verdict op, its gate (`off` outside approval mode) and its writes were built in commit 2. A verdict is refused once the selection is submitted, so the `rejected` list locks with it.
- **`ProofingStore`:**
  - It gains an optimistic `rejected` set beside `favourites` (the approved photos), and `setVerdict(photo, 'approve' | 'reject' | 'none')`.
  - Its ops coalesce with the queue's `verdict|<photo>` key. Going back to the confirmed verdict sends nothing.
  - The success, refusal and unreadable-request paths join lane C's shared `rollBack`.
  - A verdict given before identify waits like a heart.
  - It also gains `verdictsShown` and `verdictOf`.
- **`ApprovalButtons`:**
  - Two `aria-pressed` toggles ("Approve photo N", "Reject photo N") replace the heart on each tile and in the lightbox. Pressing the pressed one clears the verdict.
  - Approved is the `accent` fill; rejected is the solid scrim with a ring.
  - In the lightbox, `A`, `X` and `0` approve, reject and clear; `F` stays with hearts.
- **Filenames:**
  - `PhotoRef` keeps the tuple's 7th element. When the gallery shows filenames, the grid draws each one on a scrim badge at the tile's bottom left, and the lightbox shows it beside the counter ("3 of 50 · DSC_4703.jpg").
  - The badge is drawn over the photo, not under it, so the justified layout's boxes stay as computed.
- **The bar** in approval mode reads "Approve or reject — 12 of 50 approved · 3 rejected". The review opens before any verdict.
- **The review** in approval mode:
  - three chip tabs with counts: *Approved* (what is submitted), *Rejected* and *Undecided*;
  - each tile carries the buttons instead of *Remove*;
  - *Undecided* lists every photo without a verdict, so the page loads all the sets' pages while the review is open;
  - its count is the sets' total minus the verdicts.
- **The studio:** *How they choose* (`Segmented`: Hearts / Approve or reject) sits at the top of `ProofingFields`, agreed with lane C. Choosing *Approve or reject* turns *Show filenames* on (D7.2), and the photographer can turn it off again. `ProofingValue` carries `mode`; the server already took `proofing.mode`.
- **Tests:**
  - `store.test.ts`: verdict coalescing, the undo, the refusal roll-back, a verdict before identify, and no verdicts outside approval, in a preview or once submitted;
  - `approval.test.tsx`: the buttons, filenames, `A`/`X`/`0`, the bar, and the review's tabs and counts;
  - the studio card's mode and filenames prefill.

**T7.12a continue on another device, lane B, 2026-12-02.**
- **The route:** `POST /api/g/[slug]/continue` goes through `requireVisitor` (any open feature, and a new `continue` rule of 10 an hour). It answers `{ url, expiresAt }`: `/g/<slug>?continue=<token>`, valid for 7 days. Nothing is written but the rate hit.
- **Deviation from D7.16:** the token is `<visitor id>.<exp>.<MAC>`, not `<exp>.<MAC>`. The page must know whose `mp_` to set, and the MAC over `continue|v1|<gallery id>|<visitor id>|<exp>` (the proof key) binds it. Agreed with lane A.
- **`worker.ts`, the page:**
  - The token's visitor id joins the FIRST batch's candidate ids, so the state reads cost no extra round trip.
  - Once the gallery opens (a password gallery shows the gate first, and the token waits for the page after it), a live token for this gallery whose visitor still exists sets that visitor's `mp_` (1 year) and their state rides on the page.
  - It wins over another `mp_` the browser holds.
  - An expired token, another gallery's, an unknown visitor's or a malformed one changes nothing.
- **The browser:** the gallery page strips `?continue=` at once (`stripContinueParam`, the hash and other parameters kept). The gate leaves it.
- **`ContinueLink`**, at the end of the review once the visitor is known: *Get a link*, then the link with *Copy*, and the warning "Anyone with this link can change your selection. It works for 7 days."
- **Tests:**
  - the token (7 days, the gallery and visitor bound, other keys and a proof cookie's MAC refused, malformed values);
  - the route (the link verifies, 401/403, the rate rule);
  - the page (a fresh browser gets the state and `mp_`, the token wins over another cookie, refusals, the gate);
  - the client (the parameter stripped, the link and *Copy*).
- **Left for T7.12b:** shared lists, after lane C's T7.11 named lists.
- **Browser look** (approval mode and the continue link together, Chromium, `next dev`, one seeded approval gallery, 2026-12-02):
  - **Approval mode:** the tiles' buttons and filenames; identify before the first verdict; `A`/`X`/`0`; the bar's counts; the review's three tabs. Undecided listed exactly the photos without a verdict.
  - **The continue link,** opened in a second, cookie-free context, showed the same verdicts and "Choosing as Bea". Its address bar dropped the token, and its `mp_` was set. A verdict given there showed in the first browser after a reload.
  - **360 px:** the two buttons (44 px hit areas) and the filename fit each tile.
  - No bug was found.

**T7.12b shared lists, lane B, 2026-12-02.**
- **The routes:** `POST`/`DELETE /api/g/[slug]/lists/[listId]/share` go through `requireVisitor` (the `lists` rule) and work on the visitor's own named lists only (another visitor's, or a system list → 404).
  - *Share list* sets a random 128-bit token (base64url, 22 characters), or keeps the one the list has (`coalesce`), so sharing twice gives the same link.
  - It answers `{ id, shared: true, url }`. *Stop sharing* nulls the token, so every link answers 404 at once, and sharing after gives a new link.
- **`worker.ts`, the page:**
  - A well-formed `?list=` (22 base64url characters; anything else is never read) adds two reads to the FIRST batch, both by the slug and the token: `sharedListStatement` (the list, and whose it is with *Guest N*) and `sharedListPhotosStatement` (ready, visible photos in the gallery's order, ≤ 2,000, through `favorites`' key).
  - **Access first:** a password gallery shows its gate, and the token waits.
  - **A token naming no list** of this gallery → the 404 page.
  - **Otherwise** a view with `sharedList` (`{ name, sharedBy, photos }`), filenames only when the gallery shows them, never cached.
  - `GUEST_NO` moved to the import-free `visitors/types.ts` (`read.ts` re-exports it) for this edge read.
- **The browser:**
  - **`SharedListPage`:** the gallery's header, the list's name, "Shared by Maria · 12 photos", the grid and the lightbox; no heart, verdict, download or review.
  - **`ShareListButton`** in lane C's `ListReview`: *Share list* (the link copied and shown); once shared, *Copy link* (asks again: the page only knows `ListState.shared`) and *Stop sharing*.
  - **The store:** the lists' pure parts (`ListState` with `shared`, the member helpers) moved to `proofing/lists.ts` for the 700-line guard, agreed with lane C. The store keeps `setListSharing` and is now 682 lines.
- **Tests:**
  - the routes (the token's shape, the same link twice, stop and a new link, another visitor's and system lists, no `mp_`);
  - the page (read-only, the order, a hidden photo left out, revoked, foreign and malformed tokens, the gate);
  - the client (share, copy, stop; a shared list after a reload; the read-only page);
  - lane C's two list-state expectations now carry `shared`.

**T7.11, named lists (lane C, 2026-12-02).** The edge `list` op (insert and delete, `off` for a list not the visitor's, the 2,000 cap, ≤ 3 lists a flush) was already built; this adds the routes and the client. Sharing is T7.12.
- **Routes**, through `requireVisitor(req, slug, 'lists')` (30 an hour), logging ids only, never the name:
  - `POST /api/g/[slug]/lists` `{ name }`: 201 with the list.
  - `PATCH …/lists/[listId]` `{ name }` and `DELETE …/lists/[listId]`: the visitor's own named lists only. Another visitor's list, a system list or a bad id answers 404.
- **The name** (`parseListName`): NFC, invisible characters removed, spaces collapsed, 1–40 code points.
- **The caps are in the writes** (`insertNamedListStatement`, `renameNamedListStatement`): ≤ 10 a visitor (`NAMED_LISTS_MAX`, now in the import-free `types.ts`) and no repeated name, case-insensitive. A refusal reads its reason after: 409 `LIST_LIMIT` or `LIST_NAME_TAKEN`. A delete removes the list's `favorites` rows, then the list, in one batch.
- **Client:**
  - `takeBatch` keeps a flush to ≤ 3 named lists (a 4th list's op waits, in order), so the edge never refuses the whole flush.
  - `ProofingStore` gains `lists` (from `me.lists`, optimistic membership), `toggleInList` (a proof op batched with the hearts, rolled back when refused), `createList` (asks who they are first), `renameList` and `deleteList` (which drops that list's queued ops).
  - Lists never lock (they stay open after a submit) and are hidden in a preview.
- **The lightbox's panel** is now `PhotoPanel`: *Add to list* (`ListPicker`: a checkbox per list; *New list* creates one and puts the photo in it; at 10, a line instead), then the retouch chips, then the notes. Its toggle names what it holds (`photoPanelLabel`): *Lists*, *Lists & notes*, *Lists & retouch*, *Retouch & notes*, or *Details* for all three.
- **The review:** the named lists' tabs follow *Favourites* (favourites mode) or lane B's *Approved*, *Rejected* and *Undecided* (approval mode). A list's tab (`ListReview`) shows its photos with *Remove*, *Rename* and *Delete list* (asked first; the photos stay in the gallery). A deleted list's tab falls back to the first. Without lists, favourites mode has no tabs.
- **Tests:**
  - the routes (13: requireVisitor first, the name, 40 code points, the name taken, the 10th and 11th list, own lists only, delete with its photos);
  - the store (6) and the queue's list cap;
  - the page (14: the label table, ticking a list, New list, ten lists, the review's tabs, Remove, Rename and Delete with the fallback, approval mode's order, no tabs without lists).

**Verification 2, 3 and 4 (lane C, 2026-12-02)**, on master `3281baf` (V2 and V3 began on `b212e44`; nothing in between touched what they cover).
- **Setup:**
  - `next dev` on 8898; the relay (`scripts/relay-dev.mjs`) on 8790, sharing the worktree's local D1; Mailpit in Docker;
  - a local seed only: a published selection gallery, 30 photos, 50 included, *Ask visitors* = name;
  - Playwright Chromium, one browser at a time; second visitors in separate, cookie-free contexts.
- **V2 (M1), all passed:**
  - **The identify dialog** opened on the first heart only. Turnstile's test key: pressing *Continue* before the check finishes says "Wait for the security check, then try again", as designed.
  - **Hearts:** 20 quick hearts went in **one** flush of 20 ops (≤ 3 required). A reload kept all 23.
  - **Hiding a hearted photo** in the manager: the client's count dropped to "22 of 50 included" after a reload (29 tiles).
  - **Review:** *Remove* and *Undo* (22 → 22), two removed (20), then *Submit 20 photos* with the note `<i>Please</i> print the "first" two & thanks <script>alert(1)</script>`.
  - **The email:** Mailpit got "Anna & Ben — a selection was submitted" (no visitor name in the subject). The note is escaped in the HTML (`&lt;i&gt;`, `&lt;script&gt;`, `&amp;`) and plain in the text part ("Maria submitted 20 photos (of 50 included)"). The job holds ids only.
  - **The lock:** after a reload the hearts were disabled.
  - **Delete of a selected photo:** 409, "One of these photos is in a submitted selection. Ask the client to reopen it first."
  - ***Make a change*** unlocked the hearts. A new heart and *Submit 21 photos* sent a **second** email.
  - **Password:** the studio added one; the client's next load showed the gate and, after the password, the 21 photos intact. With the page open, the studio **changed** it. The client's next heart got `POST /proof` → 401, the page reloaded to the gate, and after the new password the 21 were intact. The heart refused in between was not applied, as designed.
  - ***New link***: the old address answers 404. The new one opened without the gate (the access cookie stays valid) and with the selection kept.
  - **Not run here:** *Delete and purge* (the purge tests cover the proofing rows), and `npm run preview`.
- **V3 (M2), all passed:**
  - **The digest:** three notes (08:39:36–52) queued **one** `proofing.notes` job (`run_after` 08:54:36, ids only). The relay sent one email, "Anna & Ben — new notes from your client": "3 new notes from 1 person", the studio link, no note text and no name.
  - **The thread:** the `<b>` of a note showed as text. The studio's reply in the drawer appeared in Maria's thread. Ana, a second visitor in a fresh context, saw an empty thread.
  - **Retouch chips:** pressed before identify, then applied. While submitted, all five were disabled with the reason, and lists stayed open.
  - **The studio:** the badge showed ♥, the retouch mark and the unread dot, and the dot turned to "notes, all read" once the drawer opened. The drawer listed "Asked for: Brighter".
- **V4 (M3), all passed:**
  - **Shared list:** "Print wall" (2 photos) shared from the review. Its link in a cookie-free context showed the **password gate first**, then "Shared by Maria · 2 photos", with no hearts and no downloads. After *Stop sharing*, the link answered **404**.
  - **The continue link,** in a fresh context: the gate first, then the same 21 hearts; `?continue=` was stripped from the address.
  - **Approval mode** (*How they choose* → *Approve or reject*): in the lightbox `X` rejected and `A` approved. The review showed "Approved 20 · Rejected 1 · Undecided 8", then "Print wall 2".
- **Fixes:**
  - the badge's spoken name had a gap ("unread notes , open the client proofing of …"). It is now one sr-only span, and a test pins the exact name.
  - (`b212e44`, from the T7.10 look, joined the parts with commas.)
- **Found, not changed (for lane A, the owner's files):**
  - Locally, every email to the **account** (`proofing.submitted`, the notes digest, security notices) fails `ACCOUNT_MISSING` until an `admin_account` row exists, because the relay's `.dev.vars.example` has no `ADMIN_EMAIL`/`ADMIN_PASSWORD_HASH`. Emails with a **link** fail `SITE_URL_MISSING` (retried) without a website address or `SITE_URL`.
  - For this run I added `ADMIN_EMAIL`, `ADMIN_PASSWORD_HASH` and `SITE_URL=http://localhost:8898` to the local, gitignored `apps/relay/.dev.vars` and set the failed job back to pending.
  - Proposal: those lines in `apps/relay/.dev.vars.example` (then `npm run cf-typegen`) and one sentence in deployment.md → *Email → Locally*.

## Checklist

- [x] T7.1 Migration 0008, the five query modules, edge builders, `rate_limits/public.ts`
- [x] T7.2 Photo and gallery purge hooks, the lock condition and pre-check, `settings.proofing`
- [x] T7.3 Proof key, `mp_`, `requireVisitor`, identify/forget routes, guard `visitor-routes-require-visitor`
- [x] T7.4 `POST /g/<slug>/proof` in `worker.ts`, page state, filenames (S7.1: statements and parameters tested; the bundle size waits for `build:worker`)
- [x] T7.5 Client: store and queue, hearts, identify dialog, favourites bar, review, mobile bar (the bottom nav waits for Phase 9)
- [x] T7.6 Submit, reopen, `proofing.submitted`
- [x] T7.7 `Progress` primitive
- [x] T7.8 Studio: proofing settings, heart badges, Proofing card
- [x] T7.9 Notes: threads, reply, unread, digest (M2)
- [x] T7.10 Retouch requests (M2)
- [x] T7.11 Named lists (M3; sharing is T7.12)
- [x] T7.12 Shared lists, continue link (M3)
- [x] T7.13 Approval mode (M3)
- [ ] Verification 1–5 (6 once deployed): 2–4 passed locally 2026-12-02 (lane C); 1 = `npm run verify` green on master and `build:worker` passes (lane A, 2026-12-02), S7.1's size is over its bound, accepted by the owner (commit 2 notes); 5 (Safari, iPhone, Android) is the owner's

## Open questions

**Answered by the owner on 2026-11-27: 2–15 as recommended; 1 changed (D7.23: what is asked is a
gallery setting: nothing, a name, an email, or one *Email or name* box, shared with Phase 9's
downloads); 14 confirmed with "a shared list needs only what the gallery needs" (no password, no
gate). The AGENTS.md amendment of question 2 (D7.5) is approved; it lands with commit 2.**

| # | Question | Recommendation | Why |
| --- | --- | --- | --- |
| 1 | **Client identity** (index question 1): how does a visitor become "Maria"? | A name (required) and an email (optional) at the first heart, with Turnstile, remembered per gallery and browser by a signed cookie (D7.3, D7.4); *Continue on another device* link in M3 (D7.16); an email sign-in link later, if ever. | No accounts or passwords for clients; the studio can tell selections apart; the couple-on-two-devices case is covered without sending visitor email (D3.15). |
| 2 | **Turnstile once, then the cookie**: may visitor writes after the first skip Turnstile (an AGENTS.md amendment, D7.5)? | Yes, with the guard and per-visitor rate limits. | Turnstile per heart is unusable; the cookie is minted only after Turnstile, like an admin session after sign-in. |
| 3 | **What is submitted**: the hearts, or any list? | The hearts (the `favourites` list) are the selection, counted against the number included; named lists are for organising and sharing and are never submitted (D7.9, D7.17). | One selection per visitor is what Phase 8 reviews and exports; the mockup's "Album / Print wall / Grandma" still work as lists. |
| 4 | **Over the included number**: allow submitting more? | Allow it, show "2 over the 50 included" in the alert tone, and say so in the email (D7.9). | No prices in this product; the photographer decides what to do with extras. |
| 5 | **Reopen**: can the client reopen a submitted selection by themselves, and is the studio emailed? | Yes, until Phase 8 delivers; no email on reopen, a new email on resubmit; the manager shows "Reopened" (D7.9). | The mockup's *Make a change*; one email per final state, not per click. |
| 6 | **Lock reach**: which manager actions does a submitted selection block? | *Hide* and *Delete* (409 with the count); *Move* and *Show* stay allowed (D7.11). This narrows D5.24, which named move too. | A move keeps the photo id, so the selection is intact; blocking it would only get in the photographer's way. |
| 7 | **Notes privacy**: does every visitor see every note on a photo? | No: a thread is one visitor and the studio (D7.14). | Bride and mother should not read each other's notes; the mockup shows a two-party thread. |
| 8 | **Notes email**: per note, a digest, or none? | At most one email an hour per gallery, without the notes' text, no switch for now (D7.13). | Enough to notice; a burst of 20 notes is one email; the text is in the manager. A switch can join Settings → Emails later. |
| 9 | **Retouch kinds**: fixed or photographer-defined? | The mockup's five, fixed in code; free text goes in a note (D7.15). | Covers the mockup; adding a kind is one registry line, no migration. |
| 10 | **Proofing on sharing galleries**: available? | Yes, but off by default (`enabled: null` = by purpose, D7.2). | A sharing gallery may still want "pick your album photos"; existing galleries need no backfill. |
| 11 | **Emails to visitors in Phase 7** (a copy of their selection)? | None. | Keeps the studio's domain from mailing addresses strangers typed (D3.15); Phase 9's download capture is the first visitor email, under D3.15's caps. |
| 12 | **Show filenames**: default? | Off; turned on by choosing *Approve or reject* (the Commercial preset). | Wedding clients do not need `DSC_0478`; commercial clients reference frames by name. |
| 13 | **Approval mode timing**: M3 or later? | M3 (before or alongside Phase 8). | It reuses the M1 model (two lists), so it is small; the Commercial preset depends on it. |
| 14 | **Shared list links**: revocable token or a signed link? | A random token stored on the list, revocable, still behind the gallery's password (D7.17). | "Stop sharing" must work at once; a list link must never open a password gallery. |
| 15 | **`uq_photos_id_gallery`**: add a unique index to `photos` for composite FKs? | Yes (+1 row written per uploaded photo). | No proofing row can ever point at another gallery's photo, enforced by the schema, not by every query. |

## Note from Phase 5 M5 (lane A, 2026-12-02)

*Replace with edited version* and *reprocess* (p05 M5) keep the photo's id, so a submitted selection,
its notes and its retouch requests stay on the photo; only the pixels change (`content_version` is
bumped, so the client sees the edit). They are **not** guarded by D7.11's lock: `PHOTO_LOCK_CONDITION`
stays on hide and delete only. `photo_revisions` rows are deleted with their photo (in
`PHOTO_DEPENDENT_DELETES`, before the photo row).

## For other plans (when this plan is approved)

- **Index** (`plan_202611_mvp.md`, lane A):
  - The Phase 7 row: status `draft`, "M1 favourites and submit · M2 notes and retouch · M3 lists,
    sharing, approve/reject".
  - Data model: Phase 7 adds `uq_photos_id_gallery`.
  - Open question 1 answered by D7.3/D7.16.
  - Architecture: `worker.ts` also answers `POST /g/<slug>/proof`.
- **p08:**
  - Reads `favorite_lists` (`kind = 'favourites'`, `submitted_at`, `note`), `favorites`,
    `retouch_requests` (`done_at` for the checklist) and `photo_comments`. The *Proofing* card moves
    into the *Selections* tab.
  - Delivery switching to sharing turns proofing off unless `enabled` is explicit.
  - Decide whether the studio can lock a selection against the client's reopen.
  - "Message the client" can reuse the notes thread (D7.14) instead of email.
- **p09:** the email-before-download prompt reuses `POST /api/g/[slug]/visitor` (name and email,
  Turnstile, the `visitors` row) and adds D3.15's caps for the first email sent to a visitor.
- **p11:**
  - `visitors.mv_id` links views to a named visitor.
  - The activity feed can derive submits, reopens and notes from the list and note timestamps.
  - Unread notes (`ix_photo_comments_unread`) feed "Needs your attention".
- **p04 M2:** Settings → Galleries defaults gain the proofing fields (D7.2).
- **p05:** D5.24's guard is now a pre-check plus a statement condition (D7.11), and move is no longer
  blocked.
