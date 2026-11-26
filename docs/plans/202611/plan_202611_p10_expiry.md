---
title: "Phase 10: Expiry and lifecycle"
type: plan
status: placeholder
updated: 2026-11-11
related: [plan_202611_mvp.md]
---

# Phase 10: Expiry and lifecycle

> **Placeholder.** Outline only, carried over from the [index](plan_202611_mvp.md). The detailed plan
> is written and reviewed when this phase is next in build order.

## Goal

Galleries publish on schedule, warn the client before they expire and act on expiry.

- **Depends on:** Phases 3, 5
- **Unblocks:** —
- **Mockups:** `NewGallery.dc.html` (Expiry), `Main.dc.html` (Expiring, Extend)
- **Scope (feature IDs):** F8, K1, K2 (hide, delete web sizes), K3, K4

## Draft tasks

- [ ] T10.1 Expiry date, Extend action, scheduled publish (`publish_at`)
- [ ] T10.2 Relay jobs: reminders 14 and 2 days before expiry (dedupe per gallery per kind)
- [ ] T10.3 After-expiry actions: hide, delete web sizes; archive

## Known open questions

- Status stored, or derived from `publish_at` / `expires_at` at read time?

## From Phase 3

- **Scheduled jobs**: `upsertScheduledJobStatement` (`lib/db/queries/jobs/write.ts`) schedules a job
  with a dedupe key, or moves it while still pending; `cancelPendingJobsStatement({ ref, kind, now,
  when? })` cancels by `ref` (a gallery's jobs: `ref = gallery:<id>`, as `gallery.purge` does). A
  reminder's dedupe key includes the expiry date, so a changed date schedules a new one instead of
  colliding with the old key (held 30 days once finished).
- Lifecycle jobs run at **priority 1** (after emails, priority 0).
- **Emails** go only through the relay: a route puts `emailJobStatement(…)` in its batch, then
  `nudgeRelay()` (docs/recipes.md → An email template). A template that needs data stores ids in its
  parameters and reads the rest in its optional `load` step at send time (model:
  `lib/email/templates/galleryReady.ts`, Phase 5 D5.20); a `JobError(code, { permanent: true })` there
  needs a sentence in `lib/email/views.ts`.
- **Emails a visitor triggers** follow D3.15 (AGENTS.md → Emails to visitors): capped per recipient
  (2 a day, `rate_limits`) and overall (a daily cap); a name a visitor typed never in a subject or a
  From/Reply-To header, stripped of control and bidi characters, ≤ 60 characters.
- **Reminders carry `List-Unsubscribe`** (D3.15).

## To be written

Design (modules, routes, migration SQL, query modules, components) · edge cases and limits (CPU,
requests, rows, security) · tests (pure helpers, routes, guards) · final checklist · definition of done.
