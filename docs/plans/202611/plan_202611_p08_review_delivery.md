---
title: "Phase 8: Review and delivery"
type: plan
status: placeholder
updated: 2026-11-16
related: [plan_202611_mvp.md]
---

# Phase 8: Review and delivery

> **Placeholder.** Outline only, carried over from the [index](plan_202611_mvp.md). The detailed plan
> is written and reviewed when this phase is next in build order.

## Goal

The photographer reviews a submitted selection, exports filenames to Lightroom/Capture One, works the retouch list and delivers the edits.

- **Depends on:** Phase 7
- **Unblocks:** —
- **Mockups:** `ProofReview.dc.html`
- **Scope (feature IDs):** I1, I2, I4–I7

## Draft tasks

- [ ] T8.1 Selections screen: lists, filters (notes, retouch)
- [ ] T8.2 Filename export: space/comma/newline, strip extensions, copy, .txt, .csv with notes
- [ ] T8.3 Retouch checklist, reopen, message the client
- [ ] T8.4 Deliver: upload edits → replace proofs → one email to the client; the gallery's purpose becomes **sharing** (full-resolution downloads unlocked, display copies at the sharing size from the uploaded edits); unlock "after selection" downloads

## Known open questions

- "Message the client": an email through the relay, or a thread in the gallery?

## From Phase 2

- The sidebar lists *Selections* as *Soon* (`components/admin/nav.ts`, `soonPhase: 8`): the commit that adds
  its page drops the flag (`nav.test.ts`). Pages start with `PageHeader`.

## From Phase 3

- **Emails** go only through the relay: a route puts `emailJobStatement(…)` in its batch, then
  `nudgeRelay()` (docs/recipes.md → An email template). A template that needs data stores ids in its
  parameters and reads the rest in its optional `load` step at send time (model:
  `lib/email/templates/galleryReady.ts`, Phase 5 D5.20); a `JobError(code, { permanent: true })` there
  needs a sentence in `lib/email/views.ts`.
- **Emails a visitor triggers** follow D3.15 (AGENTS.md → Emails to visitors): capped per recipient
  (2 a day, `rate_limits`) and overall (a daily cap); a name a visitor typed never in a subject or a
  From/Reply-To header, stripped of control and bidi characters, ≤ 60 characters.
- A delivery notice to the client is a template like `gallery.ready`: `params` hold ids only, never a
  link that acts or a secret (a failed job keeps its params for 30 days).

## From Phase 5 (M5, 2026-12-02)

- **Deliver** (T8.4) is three steps on M5's parts: `switchProcessingStatements({ galleryId, profile:
  sharing, purpose: 'sharing', now })` (`lib/galleries/switchProcessing.ts`: builders for the caller's
  batch, a new profile id, the audit row only on a change); then *Replace with edited* (the edits are
  made with the new profile at once); then *Reprocess* for the rest (the Processing card counts them
  through `revisions/stale`). Each swap bumps `content_version`, so the proofs disappear photo by photo.
- A replaced photo shows **Edited** in the manager (`photos.replaced_at`) and keeps its filename, so
  the selection export stays in Lightroom's names.
- The relay needs no new job kind: `media.purge` sweeps the old objects an hour after each swap.

## To be written

Design (modules, routes, migration SQL, query modules, components) · edge cases and limits (CPU,
requests, rows, security) · tests (pure helpers, routes, guards) · final checklist · definition of done.
