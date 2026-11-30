---
title: Recipes
type: reference
updated: 2026-11-19
related: [../AGENTS.md, architecture.md]
---

# Recipes

Step lists for the common changes. Each ends the same way: `npm run verify`.

## A table

1. `npm run db:migrations:new -- add_things` → write the SQL in the new file: TEXT uuid id, ISO
   timestamps with the `strftime` default, INTEGER 0/1 + CHECK booleans, every constraint named
   (`pk_things`, `ck_things_title`, `ix_things_created_at`). Guard: `migrations`.
2. `apps/web/src/lib/db/queries/things/`: `types.ts` (`ThingRow`, `ThingDbRow`, `ThingInput`,
   `THING_COLUMNS`, `toThingRow`), `read.ts`, `write.ts` (`*Statement` builders: pure, no `opts`), `index.ts`
   (`export *`), `things.test.ts` on `createTestDb()`. Copy `site_settings/` (or `admin_sessions/`).
3. `npm run db:migrate:local`.
4. Before deploying: is the migration safe for the code still running? (Add first, drop later.)

A table whose rows a migration seeds and tests must keep (a singleton): `createTestDb({ keep: ['things'] })`.

## An API route

1. Pure validation in `src/lib/<feature>/parseXInput.ts` + a table-driven test; the form imports the
   same parser.
2. Domain function in `src/lib/<feature>/` (`import 'server-only'`); writes in one `batch()` with the
   audit row (`lib/auth/session.ts`).
3. `src/app/api/<path>/route.ts`, `export const runtime = 'nodejs'`, every method
   `withErrorHandling(fn, { route: 'METHOD /api/<path>' })` (guard: `every-route-wrapped`); admin
   routes call `requireAdmin(req)` first (guard: `admin-routes-require-admin`); public writes check
   same-origin, Turnstile and a rate limit first (`app/api/admin/login/route.ts`).
4. `route.test.ts` next to it: the real handler on a test D1 and the test platform
   (`useTestPlatform({ db: testDb.db, env })`), mocks only at the edges (Turnstile). Assert the
   persisted effect.

## An admin screen

1. `src/app/admin/(panel)/<path>/page.tsx`: a server component inside the studio shell (the
   `(panel)` layout checks the session and draws the sidebar). Start with
   `<PageHeader title="…" description="…" actions={…} />` (`components/admin/PageHeader.tsx`, the
   page's one `<h1>`) in a `flex flex-col gap-7` column. Data through query modules; mutations through
   admin API routes (above), from client islands with `useApi`.
2. In the sidebar: its entry in `components/admin/nav.ts` (label, href, an icon from
   `components/admin/icons.tsx`). A screen listed as *Soon* drops its `soonPhase` in the commit
   that adds its page: `nav.test.ts` fails otherwise, both ways.
3. Check it at 360 px (the top bar and the Menu drawer) and 1440 px (the sidebar).

## A studio setting

Something the photographer may change (a name, an address, a choice) is a studio setting, not a var
([architecture.md → Two kinds of settings](architecture.md#two-kinds-of-settings-phase-2b)). Model:
the `studio` row and Settings → Studio.

1. A field in a `site_settings` row (one row per section, JSON; the key matches `[a-z]*`), or a
   table when it needs its own constraints (`admin_account`).
2. A pure parser in `src/lib/settings/parse<Thing>Input.ts`, shared by the route, the form and the
   reader (a stored row is parsed again: an invalid one is ignored and logged).
3. The reader in `src/lib/settings/<thing>.ts`: the row, else the env default, else the built-in
   default. It never throws on a public path. Add a `<thing>.cached.ts` (`perRender`) for server
   components.
4. An env default, if one is needed (development, a first install): a var as below, parsed into
   `Config.bootstrap`. Only `lib/settings/**` reads `bootstrap` (guard `settings-through-store`; add
   the reader's file there if it lives elsewhere).
5. An admin route: `requireAdmin` → parse → a code first if the setting can redirect or lock out
   (`requireRecentSecondFactor`) → `batch([upsertSiteSettingStatement(…), auditStatement(…)])`; the
   audit names the fields, not the values.
6. A card in a Settings section (`SettingsCard`; `components/admin/settings/nav.ts`), inside a
   `SecondFactorProvider` when the route can ask for a code; `router.refresh()` after saving.

## A gallery colour

A client gallery's accent is one of the curated swatches (plan p04 D4.5).

1. One entry in `SWATCHES` (`packages/ui/theme/gallery.mjs`): `{ id, label, hex }`, the id lower-case
   and never reused (a gallery stores it; an unknown id reads as Pine).
2. Nothing else: `galleryAccent` mixes it per theme until it is legible, the preset emits its rules,
   the contrast tests (`galleryAccent.test.ts`, `colorContrast.test.ts`) iterate the array, and
   `/admin/design` → Gallery themes shows it. If the swatch is adjusted heavily on a theme (the design
   page says *adjusted*), consider a slightly different hex.

## A gallery font

A gallery's typography is a curated pairing, never free mixing (plan p04 D4.7).

1. A new face: one `next/font/google` call in `src/app/galleryFonts.ts` (`preload: false`,
   `display: 'swap'`, `variable: '--font-g-<id>'`, the subsets of the scripts it covers) added to
   `GALLERY_FONT_CLASSES`, and a `FAMILIES` entry in `packages/ui/theme/galleryFonts.mjs` (the same
   variable, a fallback stack, `scripts`). `galleryFonts.test.ts` checks the two agree.
2. One `PAIRINGS` entry (`{ id, label, display, text, scripts }`; `scripts` = what both faces cover).
3. Check `/admin/design` → Gallery typography: the Latin and the Cyrillic title.

## A job kind

Work that must not happen in the request (an email, a cleanup) is a job the relay runs (architecture.md
→ Jobs). Model: `lib/jobs/housekeeping.ts`.

1. A `JobKind<P>` in `src/lib/jobs/<kind>.ts` (or next to its feature): `kind` (`[a-z0-9_.]`, ≤ 40),
   `version` (bump it when the payload changes; the relay must be deployed first), `maxAttempts`,
   `priority` (0 = someone waits, 1 = bulk), `backoff` (minutes), `parse` (the stored payload → the
   input, or `{ ok: false, unknown }`) and `run(payload, ctx)`: throw `JobError(code, { permanent })`,
   honour `ctx.signal`, never log a parameter.
2. Register it in `src/lib/jobs/registry.ts`. Never remove a kind while rows may use it.
3. Enqueue it in the batch of its cause, then wake the relay:
   `const job = jobStatement(kind, payload, { now }); await batch([...change, job.statement]); nudgeRelay();`
   A `dedupeKey` only for system jobs (once per key while the row exists).
4. Everything the kind imports must be relay-safe (AGENTS.md → Relay-safe code; guard `relay-graph`).
5. Test it through `runDueJobs({ mailerFor: () => memoryMailer(), trigger: 'nudge', registry: [kind] })`
   on a test D1 (`lib/jobs/runner.test.ts`).

## An email template

An email is an `email` job rendered by the relay when it sends (architecture.md → Email). Model:
`lib/email/templates/test.ts`.

1. A template in `src/lib/email/templates/<name>.ts`: `id` (stable: stored in queued jobs), `label`
   (Settings → Emails), `parse(params)` (null when they are not this template's) and
   `render(params, ctx)` → `{ subject, ...renderLayout(ctx, { heading, paragraphs, action? }) }`. Pure:
   no `server-only`, no D1; plain text in, the layout escapes. Links: `ctx.link('/path')` only. Dates:
   `lib/dates.ts`. Never a secret, a code or a link that acts in a security email; never a name a
   visitor typed in a subject (AGENTS.md → Emails to visitors).
   **Optional `load(params, { opts, to })`** (plan p05, D5.20; model `templates/galleryReady.ts`): when
   the email needs data or a secret, store only ids in `params` and read the rest at send time; `render`
   then takes what `load` returned. Throw `JobError(code, { permanent: true })` for "never sendable" (a
   sentence for the code in `views.ts`), `MailError(code, { configuration: true })` for "fix and retry".
   `load` must stay relay-safe (guard `relay-graph`). A preview: `loadAndRenderEmail`.
   A second model, `templates/proofing.ts` (plan p07 D7.13): `params` = `{ galleryId, listId }` only;
   `load` reads the visitor's label, the count and the note at send time, and a state that changed since
   the enqueue (the selection reopened) is a permanent code, because the next submit queues its own
   email. When the email must follow a guarded write, give the job `when: { sql: 'changes() > 0' }`
   so it is written only when the write changed a row (`lib/proofing/selection.ts`).
2. Register it in `templates/registry.ts`. Deploy the relay before the app enqueues it; never remove one
   while queued jobs may use it.
3. Enqueue: `const job = emailJobStatement({ template, to, params, now }); await batch([...change,
   job.statement]); nudgeRelay();` (`to` = `{ email, name? }` or `{ account: true }`).
4. Test the render (escaping, text and HTML) and the job through `runDueJobs` (`lib/email/job.test.ts`).

## A mail adapter

A new way to send (Google Workspace, say) is a `Mailer` in `packages/platform/mail/<name>.ts`:
`checkMessage(message)` first (or `buildMessage` for raw MIME), the request through `mailFetch` (abort,
the 18 s timeout), every answer mapped to `MailError` (`permanent`, `configuration`, `retryAfterSeconds`,
`detail` through `maskAddresses` with every configured id and secret). Run `describeMailerContract`
from its test over a scripted fetch (`testing/scriptedFetch.ts`). Then: a member of `MailTransport`
(`transport.ts`), a block in `parseMailSettings` (every value that reaches a URL checked; the secret
sealed under `mail.<provider>.<field>`), `unsealMailSettings`, and its fields in Settings → Emails.

## A var or a secret

- **Var** (not secret): `vars` in `wrangler.jsonc` with a comment.
- **Secret**: a line with a comment in `apps/web/.dev.vars.example` (+ your `.dev.vars`), then
  `npm run wrangler -- secret put NAME` in production, and a row in deployment.md → Secrets.
- Either way: `npm run cf-typegen` (guard `wrangler-config` fails until you do).
- Add a field to `Config` (`packages/platform/ports.ts`) and parse it in `parseConfig`
  (`packages/platform/config.ts`: trim, empty → closed feature or `null`), with a row in
  `config.test.ts`. Read it with `getPlatform().config()` on the server; a value the browser needs goes
  through `toAppConfig` → `getAppConfig()` → `AppProvider` (never a secret: `appConfig.test.ts`), never
  `NEXT_PUBLIC_*`.

## A binding

Add it to `wrangler.jsonc`, run `npm run cf-typegen`, create the resource. The guard knows the common
kinds (D1, R2, KV, queues, Durable Objects, services, `send_email`, AI, Hyperdrive, Vectorize, …).

**A binding is a port method, never a value domain code holds.** Add it to `CloudflarePlatformEnv`
(`packages/platform-cloudflare/platform.ts`), wrap it in an adapter next to `d1.ts`/`r2.ts` that
implements a port from `packages/platform/ports.ts` (a new port gets a contract suite in
`packages/platform/contract/` and an in-memory adapter for the test platform), and expose it as a
`Platform` method. Domain code calls `getPlatform().<method>()`; guard `platform-boundary` refuses the
Cloudflare type anywhere else. Add it to `testing/proxy.ts` so the contract runs in workerd.

- **R2 (media)**: done, two buckets: `MEDIA` and `ORIGINALS` → one `r2BlobStore` each →
  `getPlatform().blobs()` / `blobs('originals')` (the `BlobStore` port; a new bucket = a `BucketName`,
  a binding on both Workers, a `MEDIA_S3_*_BUCKET` var the guard ties to it, the test platform's and
  `testing/proxy.ts`'s store, and a contract run). URLs
  for the browser come from `blobUrls(config)` (`@repo/platform/blobUrls`): presigned S3 URLs in
  production, the development-only `/api/blobs/*` routes locally. Keys are generated by server code
  under a known prefix (`isBlobKey`), types are the image allowlist (`MEDIA_TYPES`). Serving gallery
  images (Phase 6) goes through the public media domain or `worker.ts` (stream, honour `If-None-Match`,
  immutable keys → `Cache-Control: immutable`), never a Next route and never presigned GETs. Add `blob:`
  to the CSP `img-src` for upload previews (already there).
- **Email**: not a binding here. The relay sends through the photographer's provider (SMTP, Brevo,
  SES, Microsoft 365): see *An email template*. (Cloudflare's own email sending is not on the free plan
  for arbitrary recipients.)
- **KV**: good for config read on every request; not for counters (eventually consistent — use D1
  upserts).
- **Cron**: the relay's one Cron Trigger (every minute) runs jobs and the daily housekeeping; add a
  periodic job in `lib/jobs/periodic.ts`, not a new cron (the free plan allows 5 per account).

## Caching

The root layout is **static** (plan p06 D6.2): a page that reads D1 or the env declares
`export const dynamic = 'force-dynamic'` itself, or sits under a layout that does (`app/admin/layout.tsx`
covers every admin page; `app/page.tsx` has its own). Without it Next prerenders the page at build time,
where `getPlatform()` does not exist (a page that also reads `headers()`/`cookies()` is dynamic anyway).
Measure first (`npm run measure:cpu`). When renders cost too much CPU, options from cheapest to most
work:

1. **Static where possible**: a page that reads no D1/env can be static (no `force-dynamic`;
   build-time code cannot call `getPlatform()`).
2. **OpenNext's incremental cache** (`open-next.config.ts`, R2/KV-backed ISR) with `revalidatePath`
   after admin writes.
3. **A page cache in the Worker entry** (the source project's approach — a hit costs ~1 ms CPU):
   `worker.ts` serves public pages from `caches.default`, keyed by host + version id
   (`CF_VERSION_METADATA`) + path + an allow-list of query params. Freshness is a "content stamp" row in
   D1 that triggers on every content table rewrite (INSERT → soft: serve stale and refresh in a
   separate invocation through `WORKER_SELF_REFERENCE`; UPDATE/DELETE → hard: re-render before
   serving). Render only from an allow-listed request (no visitor cookies or headers), store only a
   complete 200 `text/html` without `Set-Cookie`, never cache RSC payloads. Note: the Cache API does
   nothing on `workers.dev` and preview URLs — only on a custom domain.

**Client galleries took a fourth way** (plan p06, option B, the owner's decision): a static shell
prerendered once and served from the assets by `worker.ts`, the gallery's data injected per request from
D1 (`docs/architecture.md` → The gallery path), with the photo JSON — never the HTML — cached in
`caches.default` from Phase 6 commit 3. No Next render on a gallery view, cached or not.

## A second app

`apps/admin` (say): its own `tsconfig.json` (own `@/`), `tailwind.config.mjs` spreading
`uiContentGlobs`, a `wrangler.jsonc` if it is its own Worker. Add it to `SOURCE_INDEX_ROOTS`
(`packages/core/testing/sourceIndexBuild.ts`), the `APPS` list in `every-route-wrapped`, the
`TAILWIND_CONFIGS` list in `tailwind-ui-content`, a `ts-check:<app>` script, and its own vitest
projects if it uses `@/`.

**A second Worker without UI** follows `apps/relay` (Phase 3): a `wrangler.jsonc` with `account_id`,
D1 and bucket equal to the app's (guard `wrangler-config` compares them), an `alias` for
`@repo/platform/current` (its own composition root, `withPlatform` per invocation) and `server-only`,
the same two in its tsconfig `paths`, a generated env (`cf-typegen`, run from its folder: wrangler
resolves `--env-file` against the working directory), its entry allowed by `platform-boundary`, a
`relay-graph`-style guard over what it bundles, `build:<name>` in CI's `check` and `deploy:<name>`
through `scripts/cloudflare.ts`. No `package.json` is needed: its scripts live at the root.
