# slotsync — engineering reference

> **This is the long-form reference.** It documents how SlotSync works in detail: availability,
> the slot grid, holds, payments, refunds, reminders, scheduled jobs, deployment and the test
> suite. For the project overview, quick start and screenshots, read the
> [main README](../README.md) first.

SlotSync is a public booking system for a single business: customers see live availability, hold and
pay for a slot online, and receive automated reminders, while the owner manages operating settings,
availability, services, bookings, cancellations, exports and refunds. The repository ships a
Next.js 16 App Router application in strict TypeScript, a Drizzle ORM and PostgreSQL schema
(twenty-two migrations across nine tables covering services, availability, bookings, payments,
webhook events, reminders and shared rate-limit buckets), validated environment configuration, a
Tailwind v4 design system with dark as the default theme, owner authentication via Clerk
(`requireOwner()` gating `/dashboard`, `/dashboard/bookings/[id]`, `/dashboard/availability`,
`/dashboard/services`, `/dashboard/settings` and the CSV/ICS export routes), public booking and
configurable holds at [`/book`](ARCHITECTURE.md#the-public-booking-page) and `/book/hold/[id]`, hosted Razorpay and
Stripe checkout with session resume, verified-webhook confirmation and full refund reconciliation,
dual-channel email (Resend) and WhatsApp (Meta Graph API `v26.0`) reminders, an idempotent
multi-instance background job runner (`npm run jobs`), a structured PII-free JSON logger
(`src/lib/logger.ts`), a `k6` single-seat concurrency benchmark (`npm run test:k6`), and an
operator deployment runbook in [`docs/deployment.md`](deployment.md). One command,
`npm run ci`, runs the whole verification gate and then the test suite.

## Prerequisites

- **Node.js 20.9.0 or newer.** Check with `node --version`. The `engines` field in `package.json`
  states the same floor, which matches the Next.js 16 runtime requirement and the `@types/node`
  major. Older Node versions are rejected at install time, because `.npmrc` sets
  `engine-strict=true`: without it npm prints an `EBADENGINE` warning and installs anyway, so the
  floor would be advisory rather than a rule.
- **npm**, as shipped with Node. The committed lockfile is npm's, and `npm ci` installs exactly
  the pinned versions it records.
- **A PostgreSQL server**, for the database scripts and for anything that touches data later.
  Developed and verified against PostgreSQL 17.12. The gate, the build and serving the landing
  page need no database at all; only the `db:*` scripts connect.
- **A Clerk account**, free to start, for owner login. One development instance supplies the two
  keys the app reads. See [Owner login with Clerk](ARCHITECTURE.md#owner-login-with-clerk). The gate and the
  build both pass with no keys at all, but **serving the app needs them**: `clerkMiddleware()`
  throws `Clerk keys are missing from your environment` while handling a request, so a running
  server answers 500 on every route — the public landing page included, not just `/dashboard`.
  The build never hits that path, which is why a keyless checkout still passes `npm run verify`.

## Setup

1. `git clone https://github.com/programming-vault/slotsync.git` and `cd slotsync`.
2. `npm ci` installs the exact dependency versions from the lockfile.
3. `cp .env.example .env`, then edit `.env` and fill in `DATABASE_URL` plus the Clerk values (see
   [Environment variables](ARCHITECTURE.md#environment-variables) and
   [Owner login with Clerk](ARCHITECTURE.md#owner-login-with-clerk)). Next.js sets `NODE_ENV` itself, per
   command, so it stays commented out.
4. `npm run dev` starts the development server on http://localhost:3000.

`.env` is ignored by git and holds secrets: `chmod 600 .env`, and check `git status --short` is
empty before committing anything.

For a production-style run, `npm run build` followed by `npm run start` serves the optimized
build on the same port. `npm run verify` runs the whole gate — formatting, linting, type
checking and the production build — and exits 0 on a clean checkout before any `.env` exists.
`npm run ci` runs that gate and then the suite, which is the definition of done for a change; it
needs a database, because the suite does.
With PostgreSQL running and `.env` filled in, `npm run db:migrate` brings the database up to
date by replaying the committed migrations — twenty-two (`0000`–`0021`), creating and evolving the
nine tables of the booking, payment, reminder and rate-limit schema.

## Scripts

| Script            | Command                                                                       | Purpose                                                                                                          |
| ----------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `dev`             | `next dev`                                                                    | Development server with fast refresh on http://localhost:3000.                                                   |
| `build`           | `next build`                                                                  | Standalone production build into `.next/`; also regenerates `next-env.d.ts` and the route type files.            |
| `build:runtime`   | `node scripts/build-runtime.mjs`                                              | Bundles standalone `dist/{jobs,migrate}-runtime.cjs` so production containers need zero devDependencies.         |
| `start`           | `next start`                                                                  | Serves the production build on http://localhost:3000. Run `build` first.                                         |
| `lint`            | `eslint .`                                                                    | ESLint over the whole repo: flat config, accessibility rules at error level, import boundaries.                  |
| `lint:fix`        | `eslint . --fix`                                                              | The same lint run with autofixes applied.                                                                        |
| `format`          | `prettier --write .`                                                          | Prettier over every file it owns; build output is listed in `.prettierignore`.                                   |
| `format:check`    | `prettier --check .`                                                          | Prettier in check mode, writing nothing. Fails if any file differs from the code style.                          |
| `typecheck`       | `tsc --noEmit`                                                                | TypeScript compiler in check-only mode under the strict `tsconfig.json`.                                         |
| `pretest`         | `node --env-file-if-exists=.env tests/support/preflight.cjs`                  | The database check, run once before the suite. npm runs it automatically; see [Tests](ARCHITECTURE.md#tests).    |
| `test`            | `node --env-file-if-exists=.env --test-concurrency=1 --test tests/*.test.cjs` | Acceptance suite against a real database, only if `pretest` passed. See [Tests](ARCHITECTURE.md#tests).          |
| `demo`            | `npm run test:demo`                                                           | Seeds realistic studio services, schedule, bookings, payments and reminders for local exploration.               |
| `test:demo`       | `node --env-file-if-exists=.env --test demo-tests/*.test.cjs`                 | Runs and verifies the standalone demo-fixture seeding suite in `demo-tests/`.                                    |
| `test:k6`         | `node --env-file-if-exists=.env load-tests/run-single-seat-race.mjs`          | Single-command `k6` stampede test (`1,000` concurrent users racing for 1 seat -> 1 winner, 0 overlaps).          |
| `test:k6:10k`     | `node --env-file-if-exists=.env load-tests/run-single-seat-race.mjs 10000`    | `10,000`-user `k6` concurrency test with automatic fallback to `1,000` when host RAM/FD limits are low.          |
| `verify`          | chained npm scripts                                                           | `format:check`, then `lint`, then `typecheck`, then `build`, stopping at the first failure.                      |
| `ci`              | `npm run verify && npm test`                                                  | The definition of done: the whole gate, then the suite. Needs a database; see [Tests](ARCHITECTURE.md#tests).    |
| `jobs`            | `node --env-file-if-exists=.env scripts/run-jobs.mjs`                         | Runs scheduled background sweeps (`--once` for a single cron pass; continuous daemon by default).                |
| `db:provision`    | `bash scripts/database.sh`                                                    | Provisions local PostgreSQL, creates the configured database/role, and applies all 22 migrations.                |
| `db:generate`     | `drizzle-kit generate`                                                        | Writes SQL migrations from the schema. See [Database scripts](ARCHITECTURE.md#database-scripts).                 |
| `db:migrate`      | `drizzle-kit migrate`                                                         | Applies committed migrations via `drizzle-kit`. See [Database scripts](ARCHITECTURE.md#database-scripts).        |
| `db:migrate:prod` | `node --env-file-if-exists=.env scripts/migrate.mjs`                          | Applies committed migrations via `drizzle-orm` migrator with zero `devDependencies` (used in Docker).            |
| `db:push`         | `drizzle-kit push`                                                            | Schema sync without migration files, development only. See [Database scripts](ARCHITECTURE.md#database-scripts). |
| `db:studio`       | `drizzle-kit studio`                                                          | Browses the schema in Drizzle Studio. See [Database scripts](ARCHITECTURE.md#database-scripts).                  |

## Environment variables

`.env.example` is tracked and documents every value; `.env` itself is ignored and must never be
committed.

| Variable                                          | Required | Default      | Purpose                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------- | -------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                    | Yes      | none         | PostgreSQL connection string read by Drizzle and the `db:*` scripts. Must start with `postgres://` or `postgresql://`. Local shape: `postgresql://USER:PASSWORD@localhost:5432/slotsync`; managed hosts usually need `?sslmode=require` appended.                                                                           |
| `NODE_ENV`                                        | No       | `production` | One of `development`, `test`, `production`. Next.js sets it per command (`dev` versus `build`/`start`), and validation falls back to `production` when it is unset, which is why `.env.example` leaves it commented out.                                                                                                    |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`               | Yes      | none         | Clerk publishable key, safe to ship to the browser. Development instances issue `pk_test_…`, production instances `pk_live_…`; the schema rejects anything else.                                                                                                                                                            |
| `CLERK_SECRET_KEY`                                | Yes      | none         | Clerk secret key, server only. `sk_test_…` for a development instance, `sk_live_…` for production. Never prefix it with `NEXT_PUBLIC_`, and never commit it.                                                                                                                                                                |
| `OWNER_EMAIL`                                     | Yes      | none         | The one email address allowed into `/dashboard`. Compared case-insensitively and trimmed against the signed-in user's **primary** email address. `owner@example.com` in `.env.example` is a placeholder: replace it, and use a real domain, because Clerk rejects reserved suffixes such as `.test` when it creates a user. |
| `NEXT_PUBLIC_CLERK_KEYLESS_DISABLED`              | No       | none         | `true` stops Clerk from silently creating an application for you when the keys are missing under `next dev`, which is what lets a checkout with no `.env` still start and build.                                                                                                                                            |
| `NEXT_PUBLIC_CLERK_TELEMETRY_DISABLED`            | No       | none         | `true` turns off the Clerk SDK's usage telemetry.                                                                                                                                                                                                                                                                           |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL`                   | No       | none         | Where Clerk sends a signed-out visitor: `/sign-in`, this app's own route.                                                                                                                                                                                                                                                   |
| `NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL` | No       | none         | Where a successful sign-in lands when no `redirect_url` was captured: `/dashboard`.                                                                                                                                                                                                                                         |
| `NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL` | No       | none         | Where a sign-up flow would land: `/`. `NEXT_PUBLIC_CLERK_SIGN_UP_URL` is deliberately **not** set — pointing it anywhere would name a route this app does not have, and Clerk falls back to its Account Portal instead.                                                                                                     |

Validation lives in `src/config/env.ts` and runs through Zod when a value is first read, failing
with a prettified message that names the offending variable. Reads are lazy on purpose, so the
gate and the build succeed on a machine that has no `.env` yet, while the first script that
genuinely needs the database fails loudly instead of half-starting.

Reading **any** validated value validates the whole schema at once, so the first read of
`OWNER_EMAIL` also checks `DATABASE_URL`. That is why a local `.env` needs a well-formed
connection string to render `/dashboard`, even though nothing in the owner flow connects to the
database yet. The five redirect and toggle variables in the lower half of the table are read by
Clerk from `process.env` itself and no module in `src/` consumes them, so they are documented
here rather than added to the schema.

## Project structure

```
src/
  app/          Routes, layouts, route handlers and server actions. Thin: no logic here.
  components/   Composed UI. components/ui/ holds design-system primitives.
  services/     Business logic. The only layer allowed to combine data and rules.
  db/           Drizzle schema, the queries, the connection module and migrations.
  validation/   Zod schemas for every external input.
  lib/          Shared utilities with no domain knowledge.
  config/       App constants and validated environment variables.
```

Every folder above exists. `app/dashboard/` renders the authenticated owner console (`/dashboard`,
`/dashboard/bookings/[id]`, `/dashboard/availability`, `/dashboard/services`, and
`/dashboard/settings`, each with segment `loading.tsx`, `error.tsx` and `not-found.tsx`),
`app/dashboard/export/` serves owner-authenticated CSV (`/dashboard/export/bookings`) and RFC 5545
calendar (`/dashboard/export/calendar`) downloads, and `app/dashboard/actions/` holds the owner's
server actions; `app/book/` renders
the public booking page with its own `loading.tsx`, `error.tsx` and `not-found.tsx`,
`app/book/actions/` holds the public hold, release, pay and hosted-checkout resume actions; `app/book/hold/[id]/` renders
the held time and the pay form; `app/book/return/[id]/` reads persisted payment state after checkout; `app/api/health/` serves the
container and load-balancer database readiness probe (`GET /api/health`);
and `app/api/webhooks/razorpay/` and `app/api/webhooks/stripe/` receive public, signature-verified
deliveries. `components/dashboard/` holds the full-screen operator console shell, analytics charts,
command palette, route views and action controls; `components/book/` holds the picker, status-colored
30-day availability calendar, concierge strip, date navigator, slot list, hold card, pay step and
state copy. `services/payments/` contains the provider-neutral interface, the provider modules, order
creation, webhook confirmation and claim-then-call refunds; `services/reminders/` contains the
`ReminderChannel` contract, the Resend email and Meta WhatsApp Cloud API (`v26.0`) providers, the
deterministic fake channels, business-time formatting, and `SKIP LOCKED` claim-and-dispatch sweeps;
`db/queries/` contains the queries used by those services. `services/` owns the business rules,
including `holdSlot`, `placeOrder`, `confirmPayment`, `refundPayment`, `cancelConfirmedBooking` and
`sendDueReminders`;
actions and route handlers stay thin and reach the database through those services. `validation/`
holds the Zod schemas. A folder is created by the change that first needs it, so the tree stays free
of placeholders.

`tests/` sits beside `src/` rather than inside it, so the runner, the loader and the stubs stay
out of the application tree. See [Tests](ARCHITECTURE.md#tests).

### Import boundaries

Dependencies point downward only, and ESLint enforces it through `no-restricted-imports` zones in
`eslint.config.mjs`:

```
app  →  components  →  services  →  db  →  validation  →  lib, config
```

- Route handlers and UI never contain business logic; they call a service.
- Services own the rules and are the only layer that talks to `db`.
- `db` never imports from services, components or routes.
- A server action authorizes, parses, calls a service and revalidates. It never queries `db`
  itself, which ESLint enforces for `src/app/**/actions/`.
- `lib` and `config` are the foundation and import from nothing else in `src/`.

The zones match `@/` alias imports, so cross-layer imports must use the alias rather than a
relative path.

## Interface foundation

Styling is Tailwind v4 configured in CSS: the semantic colour, type, spacing and radius tokens
live in `src/app/globals.css`, with the dark palette on `:root` as the default theme and the
light palette under a `.light` class. `next-themes` drives that class with dark as the default,
no system dependence and no flash on load. Design-system primitives — button, card, badge, dialog,
sheet, input, label, skeleton, separator and sonner toasts — live in `src/components/ui/` and
compose the landing page in `src/app/page.tsx`, the public booking surface, and the operator
console across mobile (`360px`–`375px`) and desktop (`1440px+`) viewports. The root layout owns the
metadata, the `Plus Jakarta Sans` (UI), `Outfit` (headings) and `JetBrains Mono` (tabular timestamps
and prices) font variables, a skip-to-content link, and the global focus-visible styles, while
`not-found.tsx`, `error.tsx` and `loading.tsx` cover the empty, error and loading states.
Text and focus-indicator colours are measured against WCAG AA contrast in both themes.

## Owner login with Clerk

One Clerk application supplies authentication. The public side — the landing page, the booking
page at `/book`, and the provider webhooks under `/api/webhooks` — stays open to everyone with no
session and no redirect. Exactly one user, the owner, can reach `/dashboard`.

### Setting up Clerk

1. Create an account at https://dashboard.clerk.com and start a new application. Pick any name;
   the app never reads it.
2. On the **Get started** or **API keys** screen, choose **Next.js** as the framework so Clerk
   shows the plain variable names rather than a provider-specific wrapper. Copy the two keys:
   `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` (`pk_test_…`) and `CLERK_SECRET_KEY` (`sk_test_…`).
3. Do not run the `npx clerk@latest init` command the screen suggests. This repository is already
   wired: `ClerkProvider` sits in the root layout, `clerkMiddleware()` in `src/proxy.ts`, the
   owner rule in `src/services/owner.ts` and the appearance in `src/config/clerk.ts`. Running the
   initializer would overwrite that work.
4. Paste both keys into `.env`, keeping the file ignored by git.
5. Set **Invite-only** access: in the Clerk dashboard open the **Access mode** page
   (https://dashboard.clerk.com/~/user-authentication/access-mode), select **Invite-only** and
   **Save**. The API calls this mode `restricted`. It hides the sign-up prompt inside the
   `<SignIn />` component, and `<SignUp />` then works only through an invitation link. Do not use
   an allowlist instead: it only exists in Open mode and costs money once the instance is in
   production.
6. Check whether **username is required** for this instance: open the **User & authentication**
   page and look at the **Username** tab. If **Sign-up with username** is on, every user you create
   — including the owner — needs one, and creating one without it fails with `["username"] data
doesn't match user requirements set for this instance`. Turn it off if you would rather sign in
   with an email address alone.
7. Create the owner user: open the **Users** page (https://dashboard.clerk.com/~/users) and select
   **Create user**, with your own email address and a username if step 6 requires one. Give the
   address you will actually sign in with: the first email address on an account becomes its primary
   one, and that is the address `requireOwner()` compares against `OWNER_EMAIL`. Follow through the
   email Clerk sends so the account has a password you can sign in with.
8. Put that address in `.env` as `OWNER_EMAIL`. Matching is case-insensitive and trims
   surrounding whitespace, but it compares against the user's **primary** email address only, so
   a second address attached to the same account will not grant access. `owner@example.com` in
   `.env.example` is a placeholder, and Clerk rejects reserved suffixes such as `.test` when it
   creates a user.
9. No JWT template is needed. Leave the **Sessions** page at its defaults: `requireOwner()`
   fetches the email with `currentUser()` rather than reading it out of the session token.
10. `npm run build && npm run start`, or `npm run dev`. Signing in at `/sign-in` as the owner
    lands on `/dashboard`; any other account sees "Not the owner"; a signed-out visitor to
    `/dashboard` is sent to `/sign-in` and back to `/dashboard` after signing in.
11. To go live, create the production instance in the same Clerk application and swap in its
    `pk_live_…` and `sk_live_…` keys in the deployed environment. Development and production
    instances hold separate user lists, so the owner user has to be created again in production.

Steps 5 to 7 have a command-line equivalent for anyone who would rather not click: with
`CLERK_SECRET_KEY` exported, `npx clerk@latest config schema` lists the keys and
`npx clerk@latest config patch --json '{"sign_up_mode":"restricted"}'` sets Invite-only mode. The
same three values are `sign_up_mode`, `auth_access_control` and the username options.

### How owner access is restricted

Sign-up is closed and the dashboard is gated at four levels, and only the last one is a security
boundary.

1. **The Clerk instance is Invite-only** (`restricted` access mode). Public sign-up is off at the
   provider, so no new account can be created through the app.
2. **There is no sign-up route in this repository** — no `app/sign-up/`, and
   `NEXT_PUBLIC_CLERK_SIGN_UP_URL` is deliberately left unset. `/sign-in` renders `<SignIn />`
   only.
3. **`src/proxy.ts` runs bare `clerkMiddleware()`**, with no route matcher and no protection
   logic. It refreshes the session and performs the development handshake, and it is not what
   keeps anyone out: Server Actions and Route Handlers bypass middleware entirely, and Clerk's own
   guidance is that middleware is not the place to protect routes.
4. **`requireOwner()` in `src/services/owner.ts` is the actual check**, and every owner-facing
   surface — page, Server Action, Route Handler — has to call it. It awaits `auth.protect()`
   first, which redirects a signed-out visitor to `/sign-in`, then fetches the user and compares
   their primary email address with `env.OWNER_EMAIL` after trimming and lowercasing both sides.
   Anything else throws `NotOwnerError`, which `src/app/dashboard/page.tsx` catches and renders as
   a denial; every other error is rethrown to the error boundary. Unknown states fail closed — a
   missing user record or an account with no email address is denied, not admitted.

The email is fetched rather than read from the session token because the default token claims
carry `sub` but no email, and a custom claim would add a manual dashboard step plus up to a minute
of staleness. `currentUser()` calls `fetch()`, so Next dedupes it per request and the cost is one
call however many times a render asks.

Denial is caught inside the page rather than in `error.tsx` on purpose. In production Next.js
replaces a server error's message with a digest hash, so branching on `error.name` there would
work under `next dev` and fail silently in a build.

### What a signed-out visitor sees

`/dashboard` has a `loading.tsx` beside it, which Cache Components needs for a page that gates its
whole render. The consequence is that a signed-out request answers **HTTP 200**, not 307: the
static shell streams first, then the redirect arrives in the body as
`NEXT_REDIRECT;replace;…/sign-in?redirect_url=…/dashboard;307;` with `cache-control: no-store`.
The browser still ends up at the sign-in page. Anything asserting on this route should check the
response body for the redirect and for the absence of owner content, not the status code. The
prerendered `.next/server/app/dashboard.html` was audited and contains only the loading shell — no
owner copy, no email address, no `<h1>`.

## Availability management

Availability is a weekly default plus per-date exceptions, managed by the owner in
`/dashboard/availability` through server actions in `src/app/dashboard/actions/` (alongside studio
timezone, grid interval, hold duration and operating posture in `/dashboard/settings`).

**The weekly default.** `weekly_hours` holds one row per weekday the business opens, as
wall-clock `time` values in the business timezone: `09:00` means nine in the morning wherever
the business is, every week of the year. A weekday with no row is closed. `opens < closes` is a
check constraint, so an overnight range such as 22:00–02:00 cannot be stored; a business open
past midnight is two days' rows.

**Per-date exceptions.** A row in `date_exceptions` means "this date differs from the week", and
a date with no rows uses the weekly hours unchanged.

**Closed dates are explicit.** A row whose `starts_at` and `ends_at` are both NULL closes the
date. Closed is never encoded as a magic `00:00–00:00` range, which would be indistinguishable
from a mistake, and a check constraint keeps the pair both-or-neither.

**Split blocks.** One date may hold several rows, so a morning and an afternoon are set
separately: 09:00–12:00 and 14:00–17:00 are two rows on one date, and the gap between them is
simply not available.

**Stored as UTC instants.** An exception row stores `starts_at` and `ends_at` as `timestamptz`,
converted from the owner's wall-clock input by `src/services/time.ts` — the only module that
reads `business_settings.timezone`. Weekly hours stay wall clock because they recur; an
exception is tied to one real date, so it has to be an instant for the overlap rule below to
mean anything. Converting back for display is the same module's job.

Two DST cases are handled explicitly rather than silently. A local time that never occurs —
02:30 on a spring-forward date — is refused as a field error instead of being shifted. A local
time that occurs twice — 01:30 on a fall-back date — stores the earlier of the two instants and
reports `ambiguousLocalTime`, so the caller can say which one was kept.

**How the overlap rule works.** Two blocks must not overlap, and that is enforced in the
database rather than only in application code:

```sql
EXCLUDE USING gist (tstzrange(starts_at, ends_at, '[)') WITH &&)
WHERE (starts_at IS NOT NULL)
```

The predicate keeps closed rows out of the range check, because a NULL range overlaps nothing —
which is exactly why the closed-date rule below has to exist separately. Half-open `[)` bounds
let one block end at 12:00 and the next begin at 12:00. Measured on a real database: an
overlapping insert fails with SQLSTATE 23P01 and nothing is written, and a raw insert that
bypasses every layer above the database fails the same way.

**What the closed-date rule adds on top.** An exclusion constraint over ranges cannot see a NULL
pair, so without more a date could hold a closed row and open blocks at once, and nothing in the
database would say which one wins. Two things close that gap: the partial unique index
`date_exceptions_one_closed_per_date` allows at most one closed row per date, and the service
layer refuses to mix the two — adding hours to a closed date is rejected, and closing a date
that already has hours is rejected too. Closed wins in both directions, so a date is never both.

The service layer also reads the date's existing blocks before writing, so an overlap reaches
the owner as a field-level error on the time they typed rather than a database error. The
constraint stays as the backstop for two saves that race.

**Every write is owner-guarded.** Each action calls `requireOwner()` first, parses its input
with Zod, calls the rule that owns it, and revalidates `/dashboard` when something changed.
Validation failures are returned rather than thrown, so bad input cannot reach a caller as a 500. A signed-out caller is redirected to sign in, and a signed-in stranger gets a `denied`
result — a third outcome rather than a validation issue, because being told your input was wrong
is not the same as being told no.

**The currency code has to be one `Intl` can describe.** `currency` is `char(3)`, and three
uppercase letters is the _shape_ of a code rather than evidence that one exists: `XYZ` is well
formed, and `Intl.NumberFormat` accepts it without complaint, showing the code as its own symbol
and assuming two decimals. The assumption is the problem, so `createServiceSchema` and
`updateServiceSchema` both require the code to appear in `Intl.supportedValuesOf("currency")` —
the same catalogue `formatPrice` asks before it divides, which is why the rule a write is held to
and the fallback a read is left with cannot drift apart. The catalogue lives in the runtime rather
than in this repository: no list of codes is written down anywhere in `src/`, a test asserts that,
and a code `Intl` learns later is accepted the day it does with no edit here. A shape failure
(`inr`, `IN`, `INRR`) is answered by the regex with its own message; a code that is shaped right
and means nothing is answered by the catalogue rule.

That rule is worth one honest caveat, because it is easy to read it as promising more than it
delivers. The payment routing in `src/services/payments/routing.ts` refuses a currency the chosen
provider says it cannot charge, and it refuses before any order is created, so no provider is left
holding an order for a charge that could never have been made. But `holdSlot` already refuses
`price_unavailable` for a service whose currency `Intl` does not know (`src/services/hold.ts:267`),
so no held booking can reach the pay step with an unknown-shaped currency at all. The pre-order
refusal therefore guards a hand-built request — a caller that skips the hold, or a service row whose
currency was written before this rule existed — and the half that can actually fire in production is
the provider's own rejection of a charge, which arrives as the same typed refusal from the order
call rather than from the routing decision.

## Slot calculation

`availableSlots({ serviceId, date }, options?)` in `src/services/slots.ts` answers one question: for
this service on this local date, which slots could a customer book right now? It reads and returns.
It writes nothing. `readSlots` takes the same input and returns the same slots plus the reason a day
is empty; the public booking page calls that one, and nothing else calls either.

- **Input** is Zod-validated: `serviceId` as a UUID and `date` as `YYYY-MM-DD`. Bad input comes back
  as a validation result carrying field issues, and an unknown service is `not_found` on `serviceId`.
  An inactive service is an empty list rather than an error, so a public page can simply not show it.
- **Result** is `{ startsAt, endsAt }` UTC instants, sorted by start and deduplicated.
- **Options** are `now`, the single clock read for the whole call, and `onInconsistency`, the
  callback for the schema limitation described at the end of this section.

### The grid

Slots sit on a grid of `business_settings.slot_interval_minutes`, counted in minutes from local
midnight in `business_settings.timezone`, and the grid is clipped to the day's open window. A window
that opens between two grid points loses the part of the interval before it: on a 30-minute grid a
09:15 open yields 09:30, not 09:15 and not 09:00. A slot is offered only if it ends by the time the
window closes, so `duration_minutes` has to fit inside the window as well as on the grid — which is
why a duration must be a whole number of intervals, and why the service create and update actions
refuse one that is not.

### Which window applies

1. An exception row for the date with no instants closes it: zero slots, whatever the weekly hours
   say.
2. Otherwise exception blocks for the date replace the weekly hours entirely, and each block gets its
   own grid, so a split morning and afternoon are generated independently.
3. Otherwise the weekly rows for that weekday apply. The schema permits several rows per weekday even
   though the owner actions write at most one, so each is its own window and the result is
   deduplicated.

### What blocks a slot

A booking blocks a slot when `bookings_no_overlap` would refuse an insert over it: when its half-open
`tstzrange(starts_at, ends_at, '[)')` overlaps the slot **and** its status is `pending` or
`confirmed`, the exact list the constraint names in `drizzle/0005_bookings_no_overlap.sql`. `expired`
and `cancelled` do not block. A hold whose `hold_expires_at` has passed but whose status is still
`pending` **would** block, because the constraint reads the status column and nothing else — so the
read expires it first. `expireStaleHolds(now)` is one `UPDATE` over every `pending` row whose expiry
has passed, setting `expired` and clearing the expiry in the same statement, as
`bookings_hold_invariant` requires, and it runs at the top of the transaction the slot read owns. A
lapsed hold therefore stops blocking the moment a customer asks, with no scheduler running, and the
sweep is idempotent: with nothing lapsed it changes no row and costs one indexed statement. A caller
that opens its own transaction — the hold path — sweeps when it opens it and hands the transaction
over, so the read does not sweep twice.

**How long a hold lasts is a constant, not a setting.** A hold is written with
`hold_expires_at = shiftByMinutes(now, HOLD_MINUTES)` — ten minutes, from `src/config/booking.ts`,
composed with the same instant arithmetic in `src/lib/ranges.ts` that widens a booking by its buffer,
so the expiry is exactly ten minutes of elapsed time after the instant the hold was taken and the
sweep boundary is that instant, inclusive: one millisecond earlier the hold is still a hold, at it the
row is swept. `business_settings.hold_minutes` has existed since migration `0001`, is `NOT NULL` with
a positivity check, arrives on every settings row and is **read by nothing**. That is deliberate, and
`tests/hold-duration.test.cjs` fails if any file under `src/` outside the schema names the column's
identifier, so making the duration owner-configurable stays a decision somebody takes on purpose
rather than a column that gets wired up in passing.

**What the column is for, and whether it should go.** It is the shape of a decision nobody has taken
yet: how long _this_ business wants to keep a time off the list while one customer decides, which is
a trading judgement rather than a constant — a chair that takes an hour to cut may want five minutes,
a studio that sells whole afternoons may want thirty. It stays, because dropping it is a migration
that removes an option nobody has asked for, and wiring it up without that decision would let an
owner change how long a stranger holds a slot from under a request, which is the one thing the
constant exists to prevent. The day it is read, three things have to move together: the value has to
be read inside the same transaction that writes the expiry, `holdLine()` and the hold page's clock
sentence have to stop assuming ten, and the sweep boundary has to stay the row's own expiry rather
than a recomputed one.

Each blocking booking occupies its interval widened by **its own service's** `buffer_minutes`, before
and after, so the cleanup gap is respected on both sides. The buffer of the service being booked
widens nothing.

That guarantee runs in **one direction only**. Every slot offered would be accepted by the exclusion
constraint — the suite trial-inserts each one and rolls back — but the constraint knows nothing about
buffers, so some slots the database would accept are deliberately hidden. Anything that inserts a
booking has to go through the same rule rather than straight to the database.

Every blocking booking for the day is read in one range scan rather than one query per slot, using
the same `tstzrange(...) && tstzrange(...)` operator and status predicate as the constraint so its
gist index answers it. The fetched window is widened by the widest buffer in the catalogue, so a
booking that ends before the first slot can still reach into it.

### Daylight saving

The grid is wall clock and the answer is UTC, converted in `src/services/time.ts` and nowhere else:

- A start that **does not occur** that day — 02:00 and 02:30 when America/New_York springs forward on
  2027-03-14 — is skipped.
- A start that **occurs twice** — 01:00 and 01:30 when it falls back on 2027-11-07 — is taken at its
  **first** occurrence, and offered once.
- A slot's end is `duration_minutes` of elapsed time from its start, not a second wall-clock
  conversion, so a slot keeps its real length across a transition. Starting at 01:00 for 60 minutes
  on the spring-forward day ends at 03:00 local, and consecutive starts stay exactly one interval
  apart in UTC. On the fall-back day a 01:00 slot ends at 01:00 local again, an hour later in real
  time.
- A slot whose start is before `now` is not offered. One that starts exactly at `now` is.
- A hold's expiry is `HOLD_MINUTES` of elapsed time from the instant it was taken, for the same
  reason a slot's end is: on the fall-back day a hold taken at 01:55 expires at 01:05 local, ten
  minutes later in real time and fifty minutes earlier on the clock.

### The known limitation, made loud

`bookings_no_overlap` excludes over instants alone and no column ties a booking to a local day, so a
booking that straddles local midnight blocks slots on the day it reaches into, and a booking from the
previous evening can block a slot through its buffer. That is what the database would do, so the grid
does it too — but it is reported through `onInconsistency` instead of being absorbed silently, and
the default handler warns. The schema is deliberately left alone.

Two things are treated as bugs rather than data and throw `SlotGridError`: an exception block whose
stored instants do not fall on its own `date`, and a stored `duration_minutes` that is not a whole
number of intervals. Neither is reachable through the actions, and if either exists the grid would be
wrong rather than merely empty.

### Why a day has nothing in it

`readSlots` returns `{ slots, empty }`, where `empty` is null whenever a slot remains and otherwise
names the reason. The reasons are weighed in this order, because a page has to say one thing:

1. **`closed_date`** — an exception row closed the date outright. This outranks everything else
   about the day, the clock included, because it is a decision the business made rather than a
   consequence of the routine.
2. **`no_hours`** — no window the service could occupy. That covers a weekday nobody wrote hours
   for _and_ a window shorter than the service, because in neither is there an hour it could fit
   in. The name is narrower than the case, and the page says "not open on this day" for both rather
   than guessing which.
3. **`all_past`** — the day is operated and long enough, but every start is before `now`. This is
   also the answer for today once the last hour has gone, which is why it is not called "the day is
   over".
4. **`fully_booked`** — slots exist on the grid and every one of them is blocked.

`availableSlots` is the same work without the reason, and both names do it once, so the two cannot
disagree about what is free. An inactive service answers with an empty list and `empty: null`: not
being offered is a fact about the service, which a page settles before it looks at any day.

## The public booking page

`/book` is the customer's half of the system and the only route that reads the slot grid without a
session. It is server components all the way down — the one `"use client"` file under the route is
`error.tsx`, because Next requires an error boundary to be a client component — so there is no
client-side state to lose, no cookie and no `localStorage`. A reload, a back button and a link
pasted into a new tab are the same request and answer with the same markup. Under Cache Components
the route builds as **◐ Partial Prerender**: its shell is static and its content is streamed per
request, because reading `searchParams` is dynamic by definition.

The page's own render reads once and writes nothing — the control it hands a visitor posts to a
public action that does both, in one transaction of its own. One call, `readBookingPage(link, { now?, onDegraded? })` in
`src/services/booking.ts`, gathers the settings row, the catalogue, today, the timezone label and —
only for the service the link selected — the day's slots, and hands the whole set of facts to
`decidePageState`, so the order they are weighed in lives in one place instead of in a template.
Two statements for the picker, six when a service is selected, and one clock read for all of it.

### The URL contract

The state is the query string and nothing else.

| URL                                    | What the page shows                                   |
| -------------------------------------- | ----------------------------------------------------- |
| `/book`                                | The picker: every active service the business offers. |
| `/book?service=<uuid>`                 | That service on today where the business is.          |
| `/book?service=<uuid>&date=YYYY-MM-DD` | That service on that local date.                      |

- **One clock for the whole page.** `readBookingPage` accepts `now` and reads it once, so the
  default date and the grid describe the same instant. Read twice, a request at 23:59:59 could call
  one day "today" and offer slots for the next.
- **Today means today in `business_settings.timezone`**, not in the visitor's and not in UTC. The
  timezone is named on the page next to the times, with the long name and that day's offset, so a
  date on the other side of a daylight saving transition names the offset its times actually have:
  `Times are shown in India Standard Time (GMT+05:30).`
- **Every link the page renders carries both parameters**, the picker's and the navigator's alike.
  A URL with a service and no date answers with whatever day the _next_ reader's clock calls today,
  which is not the day being shared, so nothing copyable on the page omits `date`.
- **Unknown parameters are stripped and hostile ones are a state.** `?service=haircut`,
  `?date=2027-02-29`, `?date=%00`, a doubled parameter, `?service=&date=` and
  `?service=../../dashboard` each answer **HTTP 200** with a page that explains itself. The link is
  parsed by Zod into a result rather than thrown from, so nothing reaches a 500, a stack trace or an
  error digest in the browser.
- **A service that is not offered reaches the route's `not-found.tsx`.** A retired service and an
  identifier that never existed are the same dead link. `notFound()` from a partially prerendered
  page cannot set a 404 status — the shell has already been flushed by the time the catalogue has
  been read — so the response is 200 carrying `<meta name="robots" content="noindex">` and the
  boundary's copy. Only a path the route does not match at all (`/book/nope`) answers with a real
  404, and that renders the root `not-found.tsx`.
- **There is no link back to the landing page**, deliberately. The page's two ways to move are its
  own: another service and another day.

### The eleven states

| State               | What the visitor sees                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------ |
| `not_configured`    | "Not booking yet" — no settings row, or a stored timezone `Intl` does not recognise.             |
| `no_services`       | "Nothing to book yet" — the catalogue has nothing active in it.                                  |
| `malformed_link`    | The picker, plus "That link does not open a day".                                                |
| `service_not_found` | The route's not-found boundary: "That service is not available", and a way back to the picker.   |
| `service_degraded`  | The picker, plus "This service cannot be booked online", and one warning line in the server log. |
| `picker`            | "Book a time" and the catalogue.                                                                 |
| `closed_date`       | The navigator, plus "Closed on this day".                                                        |
| `day_not_operated`  | The navigator, plus "Not open on this day".                                                      |
| `all_slots_past`    | The navigator, plus "That day has already gone".                                                 |
| `no_slots_left`     | The navigator, plus "No times left on this day".                                                 |
| `slots`             | The navigator and the free times.                                                                |

Eleven states and ten headings, because `picker` and `slots` are the page working rather than
explaining itself, so they share the one `<h1>`. No sentence in any of them names a date — the
navigator above already shows which day is being explained, and a second copy of it could only
disagree with the first — and none promises a booking this page cannot make.

Two of those states are about robustness rather than about the day:

- **A broken row degrades one service, never the page.** `SlotGridError` is caught per service,
  reported through `onDegraded` (which warns by default) and rendered as `service_degraded`, with
  the header, the picker and the rest of the catalogue intact.
- **The picker does not offer a service no date could produce a slot for.** A stored
  `duration_minutes` that is not a whole number of intervals cannot start on the grid, so
  `OfferedService.bookable` is false for it and the picker names it in one sentence instead of
  linking to it — every such link would answer with the degraded notice, whichever day it asked
  for. The service is not hidden: it is still one the business offers, and a catalogue with a
  silent hole in it would be a lie of a different kind.
- **A price it cannot format is not shown at all, and is reported once per render.** `formatPrice`
  divides by the exponent `Intl` resolves for the code, so a code `Intl` has never heard of has no
  exponent to divide by, and it answers `null` instead of a number invented by assuming two
  decimals — which for a currency with no minor unit would be out by a factor of a hundred. The
  picker then renders the page's own sentence, `Price unavailable`, which lives in `state-copy.ts`
  with every other sentence the page says, so a customer is never handed a bare integer they can do
  nothing with. The stored amount is not lost: `formatStoredPrice` renders it undivided as
  `XYZ 123450`, and `readBookingPage` reports the codes **and** those stored labels through
  `onUnformattablePrices` (which warns by default) **once for the whole read**: the formatter itself
  says nothing, because it runs once per row and four rows sharing one code would say the same thing
  four times. The bare integer therefore reaches two readers only — the log line, and the owner's
  read of a row they have to go and fix. The row stays in the catalogue and stays bookable, since a
  price that cannot be shown leaves every time on the day true. Writing such a row through the
  owner's actions is refused — see [Availability management](ARCHITECTURE.md#availability-management) — so it takes
  a direct insert to produce one.

### The times themselves

Slots are rendered as text and are **not interactive**: no `href`, no `<button>`, no hover or focus
affordance, no `cursor-pointer`. Each is a list item carrying `<time dateTime="…">` with the stored
UTC instant in the attribute and the local wall clock as the text, and a screen-reader "to" behind
the `aria-hidden` dash, so `09:00–10:00` reads as a range. Making them look clickable before a
booking can be created would promise something the page cannot do; the control arrives with the
feature that can honour it.

### Responsive and accessibility, measured

The page has to work from 360px up with no horizontal scroll, one `<h1>`, a visible focus indicator
and contrast that passes on the dark palette, and every `jsx-a11y` rule is an ESLint **error**
rather than a warning, so accessibility is a gate and not a review opinion. What was measured, from
the served markup and the built stylesheet:

- **Contrast**, from the hex tokens the build ships rather than the oklch the source declares: nine
  text pairs, the lowest **7.47:1** against the 4.5:1 AA floor; five non-text pairs — the focus
  ring, a selected card's ring, a day link's border — the lowest **3.37:1** against 3:1. Four
  boundaries below 3:1 are decorative and recorded as such: a card's hairline and the page border
  carry no meaning, and a card is told apart by its background too.
- **Width**, at 360, 640, 768, 1024 and 1440px: the content box at 360px is 328px, the widest box
  in the streamed content is 151px, and the widest element that cannot wrap is the `Previous day`
  link at 143px, so nothing overflows. The only fixed widths on the route are the loading
  skeletons, and the widest carries `max-w-full`.
- **Keyboard**: every focusable element on the page is an `<a>` with an `href`, so Tab reaches all
  of it and Enter activates it with no JavaScript. The skip-to-content link in the root layout is
  the first tab stop in the document and targets `#main-content`. The day links cancel the global
  focus outline and replace it with a ring in `--ring`, which measures 5.41:1 or better against
  every backdrop it lands on.
- **Motion**: the loading skeleton's pulse stops under `prefers-reduced-motion: reduce`.

### What the hold consumed

Feature 7 — holding a slot — built on this page rather than replacing it, and this is what it used
and what it had to change to use it:

- **`readBookingPage`** returned everything a hold needed: the business name and timezone, the
  catalogue with `bookable`, the selected service, the date, `today`, `zoneLabel` and the slots as
  UTC instants. It reads and never writes, so the hold added a write beside it rather than a second
  read path. `holdSlot` in `src/services/hold.ts` is that write, and it calls `readSlots` — the same
  rule the page used — inside its own transaction, so a time it offers cannot be a time the grid
  would refuse.
- **`bookHref({ service?, date? })`** in `src/lib/links.ts` is still the only place a `/book` URL is
  assembled, and `holdHref(id)` beside it the only place a hold's is. Both are now used by forms and
  by redirects as well as by links: a refusal sends a visitor back to the day they were looking at,
  and a release sends them to the day the hold was on, so the both-parameters rule cannot be broken
  by one caller.
- **The inert list item became a form.** `src/components/book/slot-list.tsx` renders one `<li>` per
  slot, and each now carries a form that posts a hidden token, the service, the date and the instant
  to `app/book/actions/hold.ts`. The rest of the page — the picker, the navigator, the states, the
  boundaries — is as it was, which is what made the change local.
- **`buffer_minutes` is not optional, and the hold is where that was proved.** Slots are offered with
  every blocking booking widened by its own service's buffer, but `bookings_no_overlap` knows nothing
  about buffers, so the guarantee runs one way only: everything offered would be accepted by the
  constraint, and some inserts the constraint would accept must still be refused. No insert path goes
  straight to the database — `holdSlot` re-reads the grid inside the transaction that holds the
  advisory locks, and the race case that drives eight buffered starts at once asserts that the one
  row written leaves the buffer intact against all seven refusals.
- **A hold blocks its own slot immediately.** `BLOCKING_BOOKING_STATUSES` already included `pending`,
  and the constraint reads the status column and nothing else, so a pending hold with a live
  `hold_expires_at` keeps the slot off the grid with no extra query. The sweep that expires holds
  whose time has passed ships with the read itself — see [What blocks a slot](ARCHITECTURE.md#what-blocks-a-slot) —
  so a lapsed hold stops blocking the first time anything asks, and **letting a hold go frees the
  time on the very next read**: cancelling the row and clearing its expiry is one `UPDATE`, and the
  starts that come back are the held one plus every start the service's buffer had been hiding
  behind it.
- **The `bookings_hold_invariant` check constraint** requires that a pending status and a hold expiry
  are either both present or both absent, which is why confirming, expiring, cancelling and releasing
  all clear the expiry in the same statement that changes the status — the release action is the last
  of the four and the one a visitor can trigger.
- **The exclusion constraint was not touched.** `bookings_no_overlap` in
  `drizzle/0005_bookings_no_overlap.sql` is still the authority on what may be booked, and a raw-SQL
  case inserts two overlapping rows with nothing above the database involved to prove it: the second
  fails with SQLSTATE `23P01` naming that constraint. What the constraint cannot do is see a buffer,
  which is why the buffer's defence is the grid rule and the lock that makes the re-read trustworthy.
- **`EmptyDayReason` is the vocabulary for a day that fills up.** A day whose last slot is held
  answers `fully_booked`, and the page renders that as "No times left on this day" — which stays true
  whether the slots are booked or merely held. The refusal vocabulary grew beside it: the six
  `BOOK_NOTICES` a hold can be refused with are carried in the URL, and `just_taken` and
  `slot_not_offered` render the _same_ sentence — "That time is not available" — with the split kept
  for the log, because a day that has been full for a week is not a race anybody lost. A seventh,
  `lock_window_too_wide` — a candidate whose buffer-widened window spans more dates than one hold may
  lock — has no sentence of its own either: the action logs the name and renders the shared one.

## Holding a slot

A hold is a `bookings` row with `status = 'pending'` and a `hold_expires_at` ten minutes ahead of
the request that wrote it. It is not a booking: it carries no customer, takes no payment and blocks
one time while somebody decides. Everything below is what makes that one row safe to write from a
public form with no session behind it.

### One transaction, one clock, one path

`holdSlot` in `src/services/hold.ts` is the only code that writes a hold, and it runs in one
transaction that reads the clock once: sweep the lapsed holds, look for a live hold with this token,
load the business and the service, work out the widest buffer in the catalogue, decide which dates
the candidate spans, take those locks in ascending order, **re-read the grid inside the
transaction**, and only then insert. Fourteen statements on one client, and the decision is made
from the read that the locks made trustworthy rather than from the read the visitor's page was
rendered from. Nothing above `services` writes a booking row: the actions parse, call and redirect.

### The seven refusals, and what decides each

A refusal is a value, never a throw, so every way a hold can fail arrives at a visitor as a sentence
and at the log as a name. Six of the seven are carried back in the URL as `?notice=`, which is what
lets the day explain a refusal it did not witness; the seventh has no URL form and is named only in
the log.

| Reason                 | Decided by                                                                                                      | What the visitor reads                         |
| ---------------------- | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `unknown_service`      | The identifier in the form names no row at all                                                                  | "That service is not offered here"             |
| `service_inactive`     | The row exists and `active = false`                                                                             | "That service is not open to bookings"         |
| `price_unavailable`    | The stored price cannot be shown as money — a currency this runtime's `Intl` cannot format                      | "That service has no price to show"            |
| `slot_not_offered`     | The grid, re-read inside the transaction, does not offer that instant — and the day still has other free starts | "That time is not available"                   |
| `just_taken`           | The same read, and the day has **no** free start left: the grid answers `fully_booked`                          | "That time is not available"                   |
| `hold_already_exists`  | A live hold already carries this token                                                                          | "That request had already been sent"           |
| `lock_window_too_wide` | The buffer-widened window spans more than `MAX_HOLD_LOCK_KEYS` local dates, so the lock set is not derivable    | "That time is not available", named in the log |

`slot_not_offered` and `just_taken` share one sentence on purpose, with the split kept for the log:
`just_taken` fires for a day that has been full for a week as well as for a race lost a moment ago,
and only the second happened just now, so promising "somebody got there first" would be a guess.
Which of the two a loser gets follows from the day and not from the timing — measured both ways in
`tests/hold.test.cjs`, where eight holds for one start on a day with other times free are all
refused `slot_not_offered`, and eight holds for the last start of a full day are all refused
`just_taken`.

### The sweep is lazy, and that is a rule rather than an omission

There is no scheduler and no cron. `expireStaleHolds(now)` runs at the top of whichever transaction
owns the read, so the first thing any read of any day does is expire every hold whose time has
passed — a row goes from `pending` with an expiry to `expired` with `NULL`, in the transaction that
then computes the free slots. A lapsed hold therefore stops blocking the moment anybody asks, and
the slot it held is offered by the same read that swept it. The rule to keep is the placement: a
transaction that reads the grid without sweeping first would offer a time a dead hold is still
sitting on.

- **The boundary is the expiry itself, inclusive.** One millisecond earlier the hold is still a
  hold; at `hold_expires_at` the row is swept. The release compares the same boundary from the other
  side, so the two can never disagree about a row.
- **Ten minutes is a constant, not a setting.** `HOLD_MINUTES` in `src/config/booking.ts`, composed
  as `shiftByMinutes(now, HOLD_MINUTES)`, so an owner cannot change how long a customer holds a slot
  from under a request. A case sets `business_settings.hold_minutes` to 999 and still gets ten
  minutes.
- **It counts elapsed time, not wall-clock difference.** On the night the clocks fall back, a hold
  taken at 01:55 expires at 01:05 local — ten minutes later, one hour earlier on the wall.

### Both races, and the defence chosen for each

- **Two holds for one start.** The arbiter is the exclusion constraint `bookings_no_overlap`, and it
  is never re-implemented in the application. The loser's insert fails with SQLSTATE `23P01` naming
  that constraint, and the insert runs inside a savepoint so the refusal leaves the transaction
  alive enough to be mapped to a typed refusal rather than thrown: `rollback to savepoint
hold_insert`, and nothing partial survives. A case inserts two overlapping rows with nothing above
  the database involved and asserts the SQLSTATE and the constraint name come back from PostgreSQL
  rather than from a fixture.
- **Two holds that breach each other's buffer.** The constraint cannot see this one at all, so the
  defence is `pg_advisory_xact_lock` — one lock per local date the candidate's buffer-widened window
  spans, taken in ascending order, transaction-scoped — plus the rule that the grid is re-read
  inside the transaction that holds them. Not `SERIALIZABLE`: that would need a bounded `40001`
  retry loop re-running the whole read with a fresh clock, which breaks the one-`now`-per-decision
  discipline, and SSI aborts are not limited to genuine conflicts. The lock keeps READ COMMITTED,
  has no retry path anywhere and is held for two statements.
- **Two posts of one form.** A partial unique index on `hold_token` — see below — and a token read
  before the locks, so a second click is told the time it is already holding rather than that the
  time has gone.

**Why date keys are sufficient, in two inequalities.** Let `M` be the widest buffer in the
catalogue, `a` the buffer of an existing row A, and suppose a candidate B is refused because of A —
the shipped rule is `B.start < A.end + a` and `A.start − a < B.end`, with `a ≤ M`. Then `A.end >
B.start − a ≥ B.start − M` and `A.start < B.end + a ≤ B.end + M`, so **A's own row overlaps B's
widened window**: the two share an instant `t`. That instant's local date is in B's key set by
construction, and it is in A's key set because A's keys span A's widened window, which contains A's
row, which contains `t`. Both transactions therefore ask for the same key and are serialised. The
argument never needs the two transactions to agree on `M`, so an owner editing a buffer mid-flight
opens no hole: the containment "a hold's keys cover every local date its own row touches" holds
whatever `M` each transaction read.

Past `MAX_HOLD_LOCK_KEYS = 8` dates the function refuses rather than coarsening the key. A single
global key was the cheaper answer and is unsound by this same argument — it conflicts with no date
key, so a hold that took it would not be serialised against the ordinary holds inside its own
window, both would insert, and the buffer violation this section exists to make impossible would be
reachable. Refusing writes no row, so it cannot violate anything. The cap covers a 24-hour service
in a catalogue whose widest buffer is more than two days, which is data an owner would already have
noticed.

**Cost, stated honestly.** Every hold for one local date is serialised against every other hold for
that date, business-wide; holds on different dates never contend. The transaction is sweep, read and
insert with no user interaction inside it, so the wait is milliseconds — measured at 72–118ms for
the _longest_ waiter when eight holds are driven at one instant. No `lock_timeout` is set: an
xact-scoped lock cannot outlive its transaction, and a connection that hangs is a pool problem
rather than a lock problem. If a stall is ever observed, `SET LOCAL lock_timeout` maps naturally
onto `just_taken`.

### The buffer guarantee, and why the constraint cannot provide it

Slots are offered with every blocking booking widened by its own service's `buffer_minutes`, so a
haircut with a fifteen-minute buffer hides the starts either side of it as well as its own hour.
`bookings_no_overlap` knows nothing about buffers — it is an exclusion constraint over `starts_at`
and `ends_at` for rows whose status is `pending` or `confirmed` — and the guarantee therefore runs
one way only:

- **Everything the grid offers would be accepted by the constraint.** Proved by the grid's own
  construction, and the reason a hold can trust a re-read.
- **Some inserts the constraint would accept must still be refused.** Measured, not assumed: two
  holds on touching slots both landed for a service with a fifteen-minute buffer, because their rows
  do not overlap. **No insert path may go straight to the database** — it has to go through the rule
  the grid used, or the page will offer a slot the booking then cannot take.

The race case for this is the sharpest one in the suite: eight holds for eight starts a quarter of
an hour apart, all inside one another's buffers, driven together. Exactly one row is written, and
the buffer is asserted intact between that row and **every** refused start — not merely that seven
were turned away. With the advisory lock deleted, the same eight write two adjacent rows and
PostgreSQL answers `40P01 deadlock detected` in two runs out of six, because the predicate locks the
constraint takes to enforce itself contend while accepting a pair the constraint cannot see past.

### One live hold per token, by index rather than by table

`bookings.hold_token` is a nullable UUID with `bookings_hold_token_live_unique` — unique on
`hold_token WHERE status = 'pending' AND hold_token IS NOT NULL`. A dedicated idempotency table was
rejected because it would hold a second opinion about which holds are live and need its own sweep to
stay in step with this one; the partial index makes the row's own status the only opinion, so
expiring, releasing or confirming a hold frees its token with no second write. A token is issued per
rendered form — one random UUID per slot, so two visitors looking at the same time can never present
the same one and two renders a second apart produce disjoint sets, which is the proof that partial
prerendering has not baked them into the static shell. A visitor who lets go and chooses again is
making a new choice with a new token, and the released row keeps the old one as history.

### The page a hold is sent to

A hold redirects to `/book/hold/[id]`, the feature's only new route segment, prerendered as ◐
Partial Prerender with the hold streamed into it. The page reads once — `readHoldPage`, which
carries no token and no customer column, asserted over the whole result — and hands the row to a
pure function that names one of five states. The route has two client components and both are named
by a case rather than permitted by a rule: `error.tsx`, because Next requires an error boundary to
be one, and the pay control, because loading a provider's checkout script and noticing whether it
arrived are two facts about a browser that a server component cannot have. The other half of that
claim is still asserted over the page, the card, the skeleton, the pay step and both boundaries: no
state, no effect and no timer in any of them.

The control renders for one state only — a hold whose payment is still openable, which is a
`created` row with an order reference on it — and keeps exactly one piece of state: whether the
script arrived. It renders a disabled button that says it is loading, an enabled one that opens the
checkout, or an enabled one that asks for the script again, so every state it can be in has a
working step in it and the degraded one is a sentence and a retry rather than a button that does
nothing when pressed.

- **`live` — "That time is being held for you".** The row is pending and its expiry is ahead. This
  is the only state with controls on it, and the only one that renders the clock: the expiry is a
  `<time dateTime>` carrying the instant, with the date named every time rather than only when it
  differs from the slot's, because a hold runs ten minutes from a request that is usually made the
  day before. No countdown ticks, so nothing on the page needs JavaScript to be true.
- **`lapsed` — "That hold has ended".** Ten minutes gone by, whether or not anything has swept the
  row yet. Deliberately silent about whether the time is still free: by the moment this is read
  somebody may already have chosen it, and promising a free time is the one claim the page cannot
  check.
- **`released` — "That hold was let go".** The row a release writes. Different words from `lapsed`
  on purpose: a cancelled row is not a hold that ran out of time, and calling it one would be the
  only false sentence available.
- **`booked` — "That time is already spoken for".** The row became a booking. Nothing in this
  feature writes that transition, so the address a customer is already holding starts telling the
  truth about it the moment payment does, rather than needing a second page and a redirect at the
  exact instant a hold becomes a booking.
- **`not_configured` — "The times on this page cannot be shown".** A real row and no clock to
  describe it in: no settings row, or a timezone `Intl` does not recognise. Not the picker's
  sentence, because the fact is not the same — there a time cannot be shown at all, here one time
  exists and cannot be placed on a wall clock.

An address that is not an identifier, and an identifier that matches no row, are both answered by
the hold segment's own `not-found.tsx` — "No hold matches this address" — streamed as the 404
fallback rather than rendered at HTTP 200. One boundary for both ways of arriving, and it does not
say which happened, because that would tell whoever is guessing identifiers something about the ones
that exist. The identifier is read and validated before anything is looked up, so a hostile address
costs no query. A hold that has _ended_ is not this page: it is a real row with a real answer at
HTTP 200, because ending is what holds do and answering it with a dead address would make the ten
minutes look like a mistake.

### Letting go

The hold's page carries one control while the hold runs and none once it has ended. Releasing is one
`UPDATE` that sets `cancelled` and clears the expiry together, as `bookings_hold_invariant`
requires, and compares the expiry in its own `WHERE` so the answer cannot depend on whether a read
of the day happened to sweep the row first. It costs one statement, and a second only when it has to
explain itself — "that hold has ended" and "there is no such hold" are different sentences and only
the row can say which. The time is back on the very next read of the day, along with every start the
buffer had been hiding behind it. A `confirmed` row is reported as `booked` and left confirmed:
releasing is not the way to undo a booking.

### The four things this deliberately does not do

1. **Header-keyed PostgreSQL rate limiting (requires a trusted proxy for per-IP isolation).** The
   rate limiter (`src/db/queries/rate-limits.ts` and `src/services/rate-limit.ts`, re-exported from
   `src/proxy.ts`) stores shared counters in PostgreSQL's `rate_limit_buckets` table (migration
   `0017`), counting **20 requests per 600 seconds per client address per public route class**
   (`"hold"` and `"order"`) and **60 requests per 600 seconds** for authenticated `"owner"`
   dashboard actions via an atomic `INSERT ... ON CONFLICT (key) DO UPDATE` that survives restarts,
   shares state across instances, prunes expired windows automatically, and never fails open under
   many active addresses. The window is `HOLD_MINUTES` rather than a second spelling of ten minutes,
   so a budget expires with the hold it protects.

   The key is the first entry of `x-forwarded-for`, else `x-real-ip`, else one named `"shared"`
   bucket — `NextRequest.ip` was removed in Next 15 and is still absent in 16. Behind no reverse
   proxy at all (such as bare `next start` on a laptop), every visitor shares `"shared"` unless a
   client sends its own header; in production, configure the ingress proxy to overwrite
   `x-forwarded-for` as documented in [`docs/deployment.md`](deployment.md).

   It is not keyed on a hold token: the token is in a server action's request body, and consuming
   that body in middleware would leave nothing for the action to parse. On exceed the answer is
   `too_many_attempts` on `/book` (or `?limited=1` on `/book/hold/[id]`, or `{ status: "limited" }`
   on owner actions). Both webhook routes (`/api/webhooks/razorpay` and `/api/webhooks/stripe`) are
   exempt and tested as exempt: they are authenticated by signature rather than identity, and
   holding back a provider retry risks dropping a real payment event.

2. **A hold id is a capability, and there are no accounts.** `/book/hold/[id]` answers for whoever
   presents the id, and releasing is a public write guarded by nothing else — no session, no cookie,
   no owner check, because a customer has none of those. The id is a random UUID that appears in
   exactly one place, the hidden field of the page it belongs to, and the read that renders that
   page carries no other identifier: no token, no customer column, asserted over the whole result.
   What this does not protect against is an id that leaks — a shared link is a shared hold, and
   anybody holding it can let it go. The limiter in limitation 1 is also what blunts a guess, and
   it blunts one slowly: twenty requests per ten minutes per address is nothing against a UUID.

3. **A new hold starts with no customer details; a pending row may gain them at payment.**
   `customer_name`, `customer_email` and `customer_phone` are `NULL` when the hold is created. A
   valid pay submission writes all three to the booking before contacting a provider, while its status
   remains `pending`; `bookings_confirmed_has_customer` requires all three once the status becomes
   `confirmed`. No placeholder is invented to satisfy the constraint. The hold page's pay form is where
   the customer supplies those details, and the application sends none of them to a provider.

4. **`services.duration_minutes` has no upper bound.** Only `fitsSlotGrid` constrains it, so a
   stored 66-hour service is legal data. The hold's answer is the named cap and the typed refusal
   above, which keeps the lock set derivable without bounding the catalogue; the real fix is an
   interval check on the column, which belongs to the feature that owns the catalogue's write path
   rather than to this one.

## Payments

Payments are implemented behind the `PaymentProvider` interface in
`src/services/payments/provider.ts`. The application-facing services and webhook handlers use its
four operations — create an order, create a refund, ask whether a currency is supported, and verify a
delivery — and consume normalized results rather than provider payloads. The concrete Razorpay and
Stripe modules own their request fields, response parsing, signature headers, event names and wire
formats. `src/services/payments/routing.ts` is the one place that constructs a concrete
implementation (`providerForCurrency` at order time and `providerForName` at refund time, using the
provider recorded on `payments.provider`); it does not parse a provider protocol. No SDK is
installed. This boundary is asserted by the provider-contract and source-boundary tests, not just an
architectural convention.

The routing rule is deliberately one sentence: **INR goes to Razorpay; every other currency goes to
Stripe.** Each provider still decides whether it can charge the selected currency before any order is
created. The service amount and currency come from the persisted service row, in integer minor units;
values submitted by the browser cannot set or alter either. Provider order echoes are never written back to
those ledger fields, and verified webhook currency is compared with the stored service currency rather
than used to set it.

### Customer information and hosted checkout

**This application sends no PII to either provider.** The order request contains the booking id, the
service amount, the service currency and the service name as the description; it contains no customer
name, email or phone. Razorpay receives only the booking id as its receipt/reference. Stripe receives
the booking id as its client reference/metadata. We deliberately do not prefill either hosted page:
Razorpay Checkout and Stripe Checkout collect an email from the customer directly on their own hosted
pages. That information is entered by the customer to the provider and is not sent there by this
application. The provider-contract tests assert the outgoing request has no customer details.

The public pay action validates and normalizes the three customer fields, then stores them on the
booking row before a provider request. An invalid submission returns the customer to the same hold
page with field-specific copy and the attempted values in a short-lived, HTTP-only, path-scoped cookie;
they are not put in the URL. A valid request stores the normalized details and the payment claim in
one short database transaction. This means a pending booking may already have customer details; a
new hold starts with the columns null, and a confirmed booking is required by the database to have all
three. The application keeps the provider out of that transaction.

### Creating an order: claim first, call after commit

`placeOrder` first expires stale holds and validates the live hold, the service price and customer
details. Inside one transaction it claims a `payments` row with the amount and currency from the
service, and stores the booking's customer details. `payments_booking_live_unique` lets only one
concurrent request claim an active order for the booking. The transaction commits before the network
call: no connection or row lock is held while a provider responds. Calling outside the transaction
also means a second click cannot create a second provider order while the first request is in flight.
The provider order id is nullable during that interval (migration `0013`).

After commit the selected provider is called through the injected transport. A successful response is
written back in a second short transaction; the provider's echo cannot change the ledger's amount or
currency. A refusal marks the claim failed, freeing the booking for a retry while retaining the failed
attempt. If the external call succeeds but its order id cannot be recorded, the claim is deliberately
left live rather than freeing a second order: this is a fault to investigate, not a safe retry. The
provider's checkout URL is used for that response only and is not persisted. Razorpay opens its hosted
checkout over the page; Stripe returns a hosted Checkout URL.

### Webhook verification and confirmation

The public routes are `/api/webhooks/razorpay` and `/api/webhooks/stripe`. They read the exact raw
request body and verify it before parsing JSON. A bad, missing, stale or malformed signature is a 4xx
and writes nothing. Pre-verification failures are logged and never recorded, so the table stays closed to unauthenticated writers. The two schemes are intentionally different:

- **Razorpay** signs HMAC-SHA256 of the exact raw body with the webhook secret and sends a hex digest
  in `x-razorpay-signature`. Its scheme has no signed timestamp; the verifier reads `created_at` only
  after signature verification and allows an event age of up to 24 hours. The event id comes from
  `x-razorpay-event-id`.
- **Stripe** signs `<timestamp>.<exact raw body>` with HMAC-SHA256 and sends `t=` and one or more
  `v1=` values in `Stripe-Signature`. The verifier checks the signed timestamp against a 300-second
  tolerance before parsing. Stripe's event id is in the verified body.

A valid delivery is translated by its provider module into a provider-neutral event. Only a captured
event can confirm a booking, and it must match the stored provider order, amount and currency. A
return URL, query parameter, redirect or browser callback is not evidence of payment; the return page
reads the persisted booking and payment state. Other verified events are acknowledged and recorded as
ignored, not treated as captures.

Confirmation is one transaction with this lock order: insert the unique webhook event key, lock the
matching payment row, then conditionally update the pending booking. Inserting the event first makes a
replay collide on `webhook_events_provider_event_unique` before it can change payment or booking state;
the route acknowledges that exact replay with HTTP 200. Different event ids for one order serialize
on the payment row. The conditional pending-to-confirmed update gives one event the transition; a later
one observes the already-confirmed state and cannot confirm it again. The payment capture and event
outcome are committed in the same transaction as the booking transition, so a failed transaction
leaves no partial confirmation. The `(provider, provider_payment_id)` unique index protects against a
provider payment reference being reused; it is not the webhook replay key.

If a payment is captured after the hold has already been marked `expired` or released (`cancelled`),
the payment is recorded with `refund_required = true`, the booking stays unconfirmed, and its slot
remains free. Both webhook routes then trigger `refundPaymentForOrder` after the capture transaction
commits, still answering HTTP 200 even if the provider is temporarily unreachable so `refund_required
= true` stays queued for retry.

For manual Test-mode verification of real orders, cards, webhook deliveries, replays, and refunds
once an operator supplies a merchant account and a public HTTPS origin, see
[docs/razorpay-smoke.md](razorpay-smoke.md) (not run against a live account in this
repository; the committed suite uses injected transports and synthetic credentials only).

## Refunds and booking cancellation

Every refund in SlotSync is a **full refund** of `payments.amount` in `payments.currency`. Partial
refunds are out of scope, and a partial refund issued manually in a provider dashboard fails the
webhook amount check (`amount_mismatch`) rather than marking the row fully `refunded`.

### Outbound refund wire shapes and zero PII

Neither provider receives customer PII or a `reason` field on a refund request:

- **Razorpay** receives `POST https://api.razorpay.com/v1/payments/:id/refund` (`:id` =
  `payments.provider_payment_id`) with JSON `{ amount, receipt: "${payment.id}:${refundAttempt}",
notes: { booking_id } }`. Razorpay enforces `receipt` (capped at 40 characters; `${uuid}:${attempt}`
  is 38–39 characters) as an idempotency key on that payment. `"processed"` settles immediately;
  `"pending"` records `provider_refund_id` while keeping `refund_required = true` until a webhook
  lands; `"failed"` and HTTP 4xx errors map to typed refusals (`"The payment has been fully refunded
already."` / `"Duplicate receipt found"` map to `duplicate`).
- **Stripe** receives `POST https://api.stripe.com/v1/refunds` (form-encoded, pinned
  `Stripe-Version: 2026-11-18.endive`) with header `Idempotency-Key: "${payment.id}:${refundAttempt}"`
  and form fields `payment_intent`, `amount`, and `metadata[booking_id]`. `"succeeded"` settles
  immediately; `"pending"` and `"requires_action"` await webhook settlement; `"failed"` and
  `"canceled"` are refusals (`error.code === "charge_already_refunded"` maps to `duplicate`).

### Claim-then-call execution (`refundPayment` and `sweepRequiredRefunds`)

`refundPayment` in `src/services/payments/refunds.ts` mirrors order creation so no database
connection or row lock is held across an outbound HTTP call:

1. **Claim transaction:** atomically sets `refund_claimed_at = now` on a `captured` row where
   `refund_required = true`, `provider_payment_id IS NOT NULL`, `provider_refund_id IS NULL`, and
   `refund_claimed_at` is either null or older than `REFUND_CLAIM_LEASE_SECONDS` (60s). Concurrent
   callers and unexpired leases receive `in_progress` without touching the provider.
2. **Provider call outside the transaction:** calls `provider.createRefund` via `providerForName`.
3. **Outcome transaction:** `"settled"` sets `status = 'refunded'`, `refund_required = false`,
   `provider_refund_id`, and clears `refund_claimed_at` in one `UPDATE`. `"pending"` stores
   `provider_refund_id` and clears `refund_claimed_at` while keeping `status = 'captured'` and
   `refund_required = true` so sweeps do not double-POST while the bank processes the refund.
   Timeouts, 5xx errors, and duplicates clear `refund_claimed_at` **without** incrementing
   `refund_attempt` so the next retry replays the exact same idempotency key; explicit provider
   refusals increment `refund_attempt` so the next retry gets a fresh `receipt` / `Idempotency-Key`.

`sweepRequiredRefunds` processes up to `REFUND_SWEEP_BATCH_LIMIT` (25) claimable rows in ascending
`updated_at` order, ready for Feature 14's scheduled job runner.

### Refund webhook reconciliation and return page states

Both webhook routes verify and reconcile refund deliveries through `reconcileRefundWebhook` in
`src/services/payments/confirmation.ts`:

- **Razorpay:** `refund.processed` (`kind: "refunded"`) and `refund.failed` (`kind:
"refund_failed"`), reading `id`, `payment_id`, `amount`, and `currency` from
  `payload.refund.entity`. Non-terminal `refund.created` and `refund.speed_changed` stay
  `unrecognised`.
- **Stripe:** `refund.created` and `refund.updated` with `status === "succeeded"` (`kind:
"refunded"`), and `refund.failed` or `refund.updated` with `status` in `"failed" | "canceled"`
  (`kind: "refund_failed"`).

Reconciliation acquires locks in strict `payments -> bookings` order, verifies `amount`, `currency`,
and `provider_refund_id`, settles `status = 'refunded', refund_required = false` (cancelling a
still-`confirmed` booking if the refund originated in a provider dashboard), or — if an asynchronous
bank rail bounces days later with `refund.failed` — re-arms `status = 'captured'`, `refund_required
= true`, `provider_refund_id = null`, and `refund_attempt = refund_attempt + 1`.

`/book/return/[id]` (`src/services/payments/return.ts`) selects one of five states from persisted
rows alone (never URL parameters): `confirmed` ("Payment confirmed"), `confirming` ("Confirming your
payment"), `refunded` ("Your payment has been refunded"), `refund_required` ("Your payment will be
refunded"), and `unpaid` ("No payment recorded").

### Confirmed-booking cancellation and owner refund actions

`cancelConfirmedBooking` in `src/services/bookings.ts` locks the live `payments` row before the
`bookings` row — matching `confirmPayment` and `reconcileRefundWebhook` so concurrent webhook and
owner operations cannot deadlock (`40P01`) — transitions `confirmed -> cancelled` (immediately
freeing the slot in `bookings_no_overlap`), sets `refund_required = true` on a captured payment in
the same transaction, and runs `refundPayment` post-commit. `src/app/dashboard/actions/bookings.ts`
exposes `cancelBooking` and `retryBookingRefund` behind `asOwner`, Zod validation, and
`revalidateOwnerArea` for Feature 11's owner dashboard UI.

### Public routes and build output

The pay action and return page use the existing hold segment plus a distinct return segment; there is
no separate `/pay` route. These are the unique routes from the successful Next.js production build.
`○` is static, `◐` is partial prerendering with request-time content, and `ƒ` is dynamic:

| Route                     | Build kind | Purpose                                  |
| ------------------------- | ---------- | ---------------------------------------- |
| `/`                       | `○`        | Landing page                             |
| `/_not-found`             | `○`        | Root not-found page                      |
| `/api/webhooks/razorpay`  | `ƒ`        | Razorpay webhook                         |
| `/api/webhooks/stripe`    | `ƒ`        | Stripe webhook                           |
| `/book`                   | `◐`        | Public service and slot picker           |
| `/book/hold/[id]`         | `◐`        | Hold state, pay form and checkout step   |
| `/book/return/[id]`       | `◐`        | State read after hosted checkout returns |
| `/dashboard`              | `◐`        | Owner dashboard                          |
| `/sign-in/[[...sign-in]]` | `◐`        | Clerk sign-in route                      |

The five original page rows remain unchanged in this feature: `/`, `/_not-found`, `/book`,
`/dashboard` and `/sign-in/[[...sign-in]]`. `/book/hold/[id]` remains the Feature 7 route; its pay
action adds no route. The new routes are the two webhook handlers and `/book/return/[id]`. MD5 of
the normalized table body above (the route, build-kind and purpose rows, UTF-8 with LF line endings)
is recorded as `930ebda249d2f7f28eab1b38394358b1`.

## Owner dashboard

Feature 11 replaces the `/dashboard` placeholder with three server-rendered owner surfaces over the
existing availability, catalogue, booking, cancellation, and refund services — introducing zero new
business rules and zero schema migrations. Every route and server action calls `requireOwner()`
first: signed-out visitors are redirected to `/sign-in`, signed-in accounts whose primary email does
not match `OWNER_EMAIL` render the shared `"Not the owner"` state without touching booking or
catalogue rows, and every segment provides its own `loading.tsx`, `error.tsx`, and `not-found.tsx`.

### Surfaces and live controls

- **Bookings (`/dashboard` and `/dashboard/bookings/[id]`):** `/dashboard` renders a bounded schedule
  filtered by local calendar dates in `business_settings.timezone` (defaulting to
  `todayIn(timezone)` through `+14` days via `OWNER_BOOKINGS_DEFAULT_RANGE_DAYS = 14`) and optional
  `booking_status`, ordered newest first (`starts_at DESC, id DESC`), capped at
  `OWNER_BOOKINGS_PAGE_SIZE = 50` rows per page, and accompanied by the total match count. Rows and
  details whose live payment has `refund_required = true` render a visible `Refund required` badge.
  `/dashboard/bookings/[id]` exposes live forms wired to `cancelBooking` (only when `status ===
"confirmed"`) and `retryBookingRefund` (only when `payment.status === "captured"`,
  `refund_required === true`, and `provider_refund_id === null`), leaving zero dead controls once a
  booking is cancelled and its refund is settled.
- **Availability (`/dashboard/availability`):** `readOwnerAvailability` normalizes stored PostgreSQL
  `HH:MM:00` weekly rows and upcoming `date_exceptions` into the business timezone. Accessible forms
  wire directly to `updateWeeklyHours`, `addExceptionBlock` (supporting split open blocks, full-day
  closures, field-level refusals such as `overlapping_block` and `local_time_missing`, and explicit
  daylight-saving fall-back `ambiguousLocalTime` notices), and `removeExceptionBlock`.
- **Services (`/dashboard/services`):** `readOwnerCatalogue` and `listServicesForOwner` project every
  active and retired service with `priceFormattable`, `formattedPrice`, `storedPriceLabel`, and
  `fitsGrid`, reporting unformattable currency codes once per read. `/dashboard/services` wires
  create, edit, and retire/activate forms to `createService`, `updateService`, and
  `toggleServiceActive`, and renders visible per-service `role="alert"` warning banners whenever a
  stored row has an unformattable currency (`priceFormattable === false`) or an off-grid duration
  (`fitsGrid === false`) while enforcing the same validation rules as the public flow.

### Customer PII boundary

- **Detail view only:** Full `customer_name`, `customer_email`, and `customer_phone` are selected and
  rendered **only** on `/dashboard/bookings/[id]` after `requireOwner()` succeeds, because the
  business owner fulfilling the appointment is the legitimate recipient.
- **Name only on list rows:** `listOwnerBookingsPage` selects `customer_name` only at the SQL level,
  so `customer_email` and `customer_phone` never enter `/dashboard` list memory or markup.
- **Zero PII in URLs or logs:** GET filter and pagination links carry only `from`, `to`, `status`,
  and `page`. Unknown query keys (such as `?email=...` or `?phone=...`) are rejected by
  `readOwnerBookingsQuery` without echoing the parameter name or value, and no customer name, email,
  or phone ever reaches a log line.

### Owner action rate limiting

`src/proxy.ts` re-exports `RateLimitRouteClass` including `"owner"`
(`OWNER_RATE_LIMIT_MAX_REQUESTS = 60` per `RATE_LIMIT_WINDOW_MS`, 600 seconds — three times the
20-request public hold/order cap so one owner can save seven weekdays, date exceptions, and
catalogue rows in a single sitting while bounded against runaway scripts). `asOwner` in
`src/app/dashboard/actions/guard.ts` awaits `takeRequest` **after** `requireOwner()` succeeds,
returning `{ status: "limited", retryAfterMs }` on `ActionOutcome<T>` so unauthenticated or stranger
requests can neither spend nor observe the owner's budget. Backed by PostgreSQL's
`rate_limit_buckets` table (migration `0017`), the budget is shared atomically across instances and
survives restarts.

### Production build routes (Feature 11)

| Route                      | Build kind | Purpose                                                    |
| -------------------------- | ---------- | ---------------------------------------------------------- |
| `/`                        | `○`        | Landing page                                               |
| `/_not-found`              | `○`        | Root not-found page                                        |
| `/api/webhooks/razorpay`   | `ƒ`        | Razorpay webhook                                           |
| `/api/webhooks/stripe`     | `ƒ`        | Stripe webhook                                             |
| `/book`                    | `◐`        | Public service and slot picker                             |
| `/book/hold/[id]`          | `◐`        | Hold state, pay form and checkout step                     |
| `/book/return/[id]`        | `◐`        | State read after hosted checkout returns                   |
| `/dashboard`               | `◐`        | Owner bookings schedule (bounded list and GET filters)     |
| `/dashboard/availability`  | `◐`        | Owner weekly hours and date exceptions                     |
| `/dashboard/bookings/[id]` | `◐`        | Owner booking detail, full customer contact, cancel/refund |
| `/dashboard/services`      | `◐`        | Owner service catalogue and currency/grid warnings         |
| `/sign-in/[[...sign-in]]`  | `◐`        | Clerk sign-in route                                        |

## Email reminders

Feature 12 adds transactional appointment reminder scheduling, cancellation cleanup, and idempotent
email delivery over Resend's HTTP API (`POST https://api.resend.com/emails`) with zero external SDK
dependencies and zero credentials required to build or run `npm run ci`.

- **Optional configuration (`src/config/reminders.ts`, `src/config/env.ts`):** `RESEND_API_KEY`
  (`re_...`) and `REMINDER_FROM_EMAIL` are optional in `serverEnvSchema`, reject `.env.example`
  `YOUR_` placeholders, never echo malformed secret values on validation errors, and are read lazily
  when `createResendEmailProvider()` is constructed. When absent, `sendDueReminders()` skips the
  `'email'` channel cleanly (`unconfiguredChannels: ["email"]`) without throwing, calling the
  transport, or incrementing `attempts`.
- **Confirmation scheduling & cancellation cleanup (`src/db/queries/reminders.ts`):** Inside the
  `confirmPayment` transaction, confirming a pending booking schedules one `'email'` row (`ON
CONFLICT (booking_id, type) DO NOTHING`): at `starts_at - 1440m` (`REMINDER_LEAD_MINUTES`) when
  confirmed `>= 24h` ahead, at `starts_at - 60m` (`REMINDER_MIN_LEAD_MINUTES`) when confirmed
  `60m..1440m` ahead, and skipped when confirmed `< 60m` before `starts_at`. Cancelling a booking
  via `cancelConfirmedBooking` or an out-of-band refund webhook deletes unsent rows (`sent_at IS
NULL`) in the same transaction while preserving already-sent audit rows.
- **Two-transaction `SKIP LOCKED` dispatch (`src/services/reminders/dispatch.ts`):**
  `dispatchReminder` and `sendDueReminders` claim due rows (`scheduled_at <= now`, `sent_at IS
NULL`, `failed_at IS NULL`, `claimed_at` absent or expired past `REMINDER_CLAIM_LEASE_SECONDS =
60`) with `FOR UPDATE SKIP LOCKED`, verify the booking is still `confirmed` and `starts_at > now`,
  commit the claim before calling `ResendEmailProvider` over the injected `Transport` with
  `Idempotency-Key: reminder:<reminderId>`, and atomically record `sent_at + provider_message_id` on
  `2xx`, release the lease for retry on `5xx` / `429` / timeout (and malformed `2xx` up to
  `REMINDER_MAX_ATTEMPTS = 5`), or set `failed_at + failure_code` on permanent `4xx` refusals.
  Manual live-account steps live in [`docs/email-smoke.md`](email-smoke.md).

## WhatsApp reminders

Feature 13 adds code-only WhatsApp appointment reminders over Meta's WhatsApp Cloud API pinned to
`WHATSAPP_GRAPH_API_VERSION = "v26.0"` (`POST https://graph.facebook.com/v26.0/<PHONE_NUMBER_ID>/messages`),
reusing the `ReminderChannel` contract, `reminders` schema, `SKIP LOCKED` claim lease, atomic
`sent_at + provider_message_id` commit, retryability rules, and PII redaction shipped in Feature 12
with zero schema migrations and zero SDK dependencies.

- **Optional configuration (`src/config/reminders.ts`, `src/config/env.ts`):**
  `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TEMPLATE_NAME`, and
  `WHATSAPP_TEMPLATE_LANGUAGE` are optional in `serverEnvSchema`, reject `YOUR_` placeholders, never
  echo secret values on validation errors, and are read lazily when
  `createWhatsAppReminderProvider()` is constructed. When unset, `sendDueReminders()` reports
  `"whatsapp"` in `unconfiguredChannels` and still dispatches configured `'email'` reminders.
- **Template wire contract (`src/services/reminders/whatsapp.ts`):** Sends `messaging_product:
"whatsapp"`, `type: "template"` with four sanitized positional body parameters (customer name,
  business name, service name, and appointment window in `business_settings.timezone`) to the E.164
  recipient normalized via `readCustomerPhone`, recording the returned `wamid.*` identifier in
  `provider_message_id` and mapping Graph `429` (`rate_limited`), `4xx` (`graph_<code>` without
  echoing upstream PII), `5xx` (`unavailable`), and timeouts (`timeout`).
- **Dual-channel scheduling & cancellation (`src/db/queries/reminders.ts`):** `confirmPayment`
  schedules both `'email'` and `'whatsapp'` rows (`UNIQUE (booking_id, type)`),
  `cancelConfirmedBooking` and refund webhooks delete unsent rows across both channels while
  preserving already-sent audit rows, and `sendDueReminders` isolates per-channel outcomes. WABA
  sender registration, utility template approval, and customer opt-in requirements are documented in
  [`docs/whatsapp-smoke.md`](whatsapp-smoke.md).

## Scheduled jobs

Feature 14 connects all four background maintenance tasks into one idempotent, concurrency-safe
scheduler (`src/services/jobs.ts`) and CLI entry point (`scripts/run-jobs.mjs`, exposed as
`npm run jobs` for continuous periodic loops and `npm run jobs -- --once` for external cron runs):

1. **Stale-hold expiry (`runHoldExpirySweep`, every `60_000` ms):** Acquires a non-blocking
   PostgreSQL transaction advisory lock (`pg_try_advisory_xact_lock(710401, 1)` in
   `src/db/queries/jobs.ts`) and delegates directly to `expireStaleHolds(now, tx)` unchanged.
2. **Due reminder dispatch (`runReminderDispatchSweep`, every `60_000` ms):** Calls
   `sendDueReminders()` across `'email'` and `'whatsapp'` under `FOR UPDATE SKIP LOCKED` and the
   60-second `claimed_at` lease.
3. **Webhook & required-refund retries (`runWebhookAndRefundSweep`, every `60_000` ms):** Calls
   `sweepRequiredRefunds()` for cancelled or late-captured payments (`refund_claimed_at` lease) and
   retires anomalous `webhook_events` rows left with `processed_at IS NULL` past
   `UNPROCESSED_WEBHOOK_AGE_MS = 60_000` (`FOR UPDATE SKIP LOCKED`).
4. **Stuck-`created` payment reconciliation (`runPaymentReconciliationSweep`, every `300_000` ms):**
   Claims `payments` rows with `status = 'created'` and `attention_flagged_at IS NULL` (`FOR UPDATE
OF p SKIP LOCKED`, served by `payments_stuck_created_sweep_idx` from migration `0016`) whose
   booking hold has ended (`expired`, `cancelled`, or `pending` past `hold_expires_at`) **and**
   whose `created_at` is at least `STUCK_CREATED_PAYMENT_AGE_MS = 1_800_000` (Stripe's 30-minute
   minimum Checkout Session lifetime) old. Records `attention_flagged_at` and `attention_reason`
   (`hold_ended_order_unpaid` vs `hold_ended_order_unclaimed`, guarded by
   `payments_attention_invariant` and cleared automatically if a late webhook captures or fails the
   row) and **never** confirms a booking or marks a payment captured without a verified webhook.

Every sweep emits structured JSON lines (`job.sweep.completed`, `job.payment.attention_flagged`,
`job.webhook.stranded`, `job.sweep.failed`) containing counts, durations, UUIDs, provider enums,
and reason codes only — never customer names, email addresses, phone numbers, or raw provider
bodies.

## Deployment, Docker, and structured logging

Production operation is hardened across containerized multi-service deployment, shared rate
limiting, structured logging, environment parity, and operator documentation:

- **Production Docker & Compose (`Dockerfile`, `.dockerignore`, `compose.yaml`):** A 3-stage
  `node:20-bookworm-slim` build (`deps` -> `builder` -> `runner`) pairs Next.js
  `output: "standalone"` with pre-bundled `dist/{migrate,jobs}-runtime.cjs` (`scripts/build-runtime.mjs`),
  `tini` PID-1 signal forwarding, `ca-certificates`, non-root `nextjs:nodejs` (`1001:1001`), and a
  built-in `HEALTHCHECK` against `GET /api/health` (`src/app/api/health/route.ts` ->
  `src/services/health.ts`). `compose.yaml` orchestrates `postgres:17-bookworm` (`db`, private
  internal network + persistent volume), one-shot `migrate` (`node scripts/migrate.mjs`), `web`
  (`node server.js`), and `jobs` (`node scripts/run-jobs.mjs`) from one immutable image:
  ```bash
  POSTGRES_PASSWORD='<strong-db-password>' docker compose up -d --build --wait
  ```
- **Structured PII-free JSON logger (`src/lib/logger.ts`):** The sole module in `src/` permitted to
  call `console.*` (enforced by `tests/logger.test.cjs`). Emits single-line JSON records across
  webhook rejections, post-webhook refund failures, scheduled job sweeps, rate-limit refusals, and
  degraded catalogue/slot warnings while recursively redacting customer PII (`customerName`,
  `customerEmail`, `customerPhone`, embedded emails and phone numbers), raw webhook bodies and
  signatures, client IPs, credential URLs, and API tokens.
- **Environment drift & placeholder audit (`tests/env-audit.test.cjs`):** Asserts bidirectional
  parity between `.env.example` and `src/config/env.ts` (`VALIDATED_ENV_KEYS` +
  `CLERK_FRAMEWORK_ENV_KEYS`), verifies verbatim `.env.example` rejection across every connection
  and secret placeholder without echoing secret values, and restricts direct `process.env` reads in
  `src/` to `src/config/env.ts` and `src/db/preflight.ts`.
- **Operator documentation (`docs/`):**
  - [`docs/deployment.md`](deployment.md) — Production PostgreSQL & migration setup (`0000`–`0021`), environment checklist, reverse-proxy `x-forwarded-for` & raw-webhook configuration, Stripe & Razorpay webhook registration, Docker & two-process `next start` + `npm run jobs` topology, log alerting, and rollback runbook.
  - [`docs/razorpay-smoke.md`](razorpay-smoke.md) — Live Razorpay checkout, webhook, and refund smoke checklist.
  - [`docs/email-smoke.md`](email-smoke.md) — Resend verified-domain email reminder setup & smoke checklist.
  - [`docs/whatsapp-smoke.md`](whatsapp-smoke.md) — Meta WhatsApp Cloud API (`v26.0`) WABA sender, utility template, and opt-in checklist.

## Database scripts

| Script        | Command                | What it does                                                                                  |
| ------------- | ---------------------- | --------------------------------------------------------------------------------------------- |
| `db:generate` | `drizzle-kit generate` | Writes SQL migration files into `drizzle/` from `src/db/schema/`. Never touches the database. |
| `db:migrate`  | `drizzle-kit migrate`  | Applies committed migrations from `drizzle/`. Safe for every environment.                     |
| `db:push`     | `drizzle-kit push`     | Copies the schema straight into the database with no migration files. Development only.       |
| `db:studio`   | `drizzle-kit studio`   | Starts a local server on port 4983 and prints the Studio URL to browse the schema.            |

All four read `DATABASE_URL` from `.env` through `drizzle.config.ts` and the validated `env`
module, so a missing or invalid value fails with the same message the application gives.
drizzle-kit loads `.env` on its own; no wrapper or extra dependency is involved.

### generate and migrate versus push

Use **generate then migrate** for every change you intend to keep. Edit `src/db/schema/`, run
`db:generate`, review the SQL it wrote, commit it, then run `db:migrate`. Migrations stay in
version control and every environment is brought up to date by replaying the same files.

Use **push** only to iterate on a throwaway local schema, because it edits the database directly
and records nothing. It may drop columns or truncate data, and it asks for confirmation before
statements that lose data — so never run it against staging or production, and not in CI either,
where the prompt has nobody to answer it.

### Studio

`db:studio` serves no UI on localhost. It runs a local GraphQL server and prints
`https://local.drizzle.studio`, which is the hosted frontend for that server, so opening
`http://localhost:4983` returns 404 by design. Drizzle reports Studio as beta.

### The shipped schema

Nine tables: eight with UUID primary keys (plus `business_settings`'s single-row boolean primary key
and `rate_limit_buckets`'s composite string `key` primary key) and UTC `timestamptz` instants unless noted:
`services` (the catalogue: duration in minutes, a per-service buffer in minutes, price in the
smallest currency unit, ISO currency code, active flag); `business_settings` (one row — its boolean primary key enforces
that — holding business name, IANA time zone and slot interval, plus a `hold_minutes` column that is
read by nothing: the hold duration is `HOLD_MINUTES` in `src/config/booking.ts`, as
[What blocks a slot](ARCHITECTURE.md#what-blocks-a-slot) explains);
`weekly_hours` and `date_exceptions` (the availability model, described under
[Availability management](ARCHITECTURE.md#availability-management): recurring weekly blocks per weekday in
wall-clock local time, and per-date overrides stored as UTC instants, where several blocks may
share one date and a null time pair closes the day); `bookings` (a service, a UTC slot, status, hold expiry, the token that makes one submit one hold,
and customer contact details a confirmed row cannot lack);
`payments` (provider, the provider's order reference once an order has been made, its payment reference once there is one, its refund reference once a refund is accepted or settled, amount in the smallest unit, status, the `refund_required` flag, the 60-second `refund_claimed_at` lease timestamp, the positive `refund_attempt` counter, and the stuck-`created` reconciliation markers `attention_flagged_at` and `attention_reason`);
`webhook_events` (provider event id, event type, what came of the delivery and why if it was refused, the booking it was about, processed timestamp); `reminders` (channel,
scheduled time, sent time, the 60-second `claimed_at` lease, `attempts`, `provider_message_id`, `failed_at`, and `failure_code`, guarded by `reminders_outcome_invariant` and `reminders_attempts_nonnegative`); and `rate_limit_buckets` (`key`, `window_started_at`, and positive `count` guarded by `rate_limit_buckets_count_positive`).

Double-booking is prevented by an exclusion constraint, not by application code:

```sql
EXCLUDE USING gist (tstzrange(starts_at, ends_at, '[)') WITH &&)
WHERE (status IN ('pending', 'confirmed'))
```

A partial unique index cannot express this: uniqueness compares column values for equality,
while two bookings of different durations conflict by _overlapping_, which only a range
operator captures. The predicate keeps expired and cancelled bookings outside the constraint so
they free their slot; half-open `[)` bounds let back-to-back bookings touch without
conflicting; and the scope is the whole business, because availability and the slot grid are
business-level — two different services must not take the same slot either. Measured on a real
database: two simultaneous inserts targeting one slot produce exactly one winner, the loser
failing with SQLSTATE 23P01.

The hold invariant is a check constraint, `(status = 'pending') = (hold_expires_at IS NOT
NULL)`: a pending booking always carries its expiry, and confirming, expiring or cancelling
must clear it in the same statement — anything else fails with 23514.

Contact details are guaranteed the same way, at the moment the guarantee can actually be met.
`customer_name`, `customer_email` and `customer_phone` are **nullable**, and
`bookings_confirmed_has_customer` requires all three once `status = 'confirmed'` — refused with
23514, in both directions: a confirmed row cannot have a contact taken back off it either. A
pending hold therefore carries `NULL` rather than a placeholder, because a row reading
`customer@example.com` is a lie in production data, Feature 9's reminders would email it, and it
would collect in `bookings_customer_email_idx` as a customer history belonging to nobody.
Feature 8 fills the three columns at payment, where the provider's checkout asks for them
anyway; until then the hold page shows no customer details, because there are none.

Idempotency is enforced by unique constraints, and the one that makes a booking mint one order is
`payments_booking_live_unique`: `payments` on `booking_id` **while the attempt is live**, excluding
`failed`, so a second click or a second tab collides with 23505 while a declined card can still be
retried on the same booking. `payments` is also unique on `(provider, provider_order_id)`, which is
what stops one provider order being recorded against two rows, and that column is **nullable** as of
migration `0013` — the row is claimed before the provider is called, because a network call inside a
row lock is how a connection pool gets exhausted, so at claim time there is no reference to store.
Nulls never conflict in a unique index, so two claims that have not made an order yet do not collide
either. A third is unique on `(provider, provider_payment_id)` **where that reference is not null**,
because a payment identifier appears only when the customer pays; it prevents one provider payment
reference being attached twice, but it is not the webhook replay key. Migration `0014` adds
`payments_provider_refund_unique` on `(provider, provider_refund_id) WHERE provider_refund_id IS NOT
NULL`, `payments_refund_attempt_positive` (`refund_attempt >= 1`), and
`payments_refund_reference_invariant` tying `status = 'refunded'`, `provider_refund_id`, and
`refund_claimed_at` to `provider_payment_id` and `refund_required`. Webhook idempotency is the
separate unique constraint on `(provider, provider_event_id)` in `webhook_events`: a repeated event
id is acknowledged without applying the state change twice. `reminders` is unique on `(booking_id,
type)`, and `bookings` on `hold_token` **while the hold is live** —
`bookings_hold_token_live_unique` is unique where `status = 'pending' AND hold_token IS NOT NULL`,
so a second submit of one slot form is refused with 23505 naming that index, a hold that lapsed or was
released frees its token, and a row written by any other path is not forced to invent one. These
constraints protect distinct identifiers and distinct operations; they are not interchangeable forms
of idempotency.

| Main query                                | Serving index                                               |
| ----------------------------------------- | ----------------------------------------------------------- |
| Public catalogue: active services by name | `services_active_idx` (btree name WHERE active)             |
| Slot grid: weekly hours for a weekday     | `weekly_hours_weekday_idx`                                  |
| Exceptions for a date or date range       | `date_exceptions_date_idx` (btree date)                     |
| Overlapping blocks on one date            | `date_exceptions_no_overlap` (GiST, from the exclusion)     |
| One closed row per date                   | `date_exceptions_one_closed_per_date` (partial unique)      |
| Overlap lookup for a range                | `bookings_no_overlap` (GiST, from the exclusion constraint) |
| A service's bookings for a day or range   | `bookings_service_starts_idx` (service_id, starts_at)       |
| Pending-hold expiry sweep                 | `bookings_hold_sweep_idx` (partial, status pending)         |
| Customer history by email                 | `bookings_customer_email_idx`                               |
| Payments of a booking                     | `payments_booking_id_idx`                                   |
| Payment by provider reference             | `payments_provider_reference_unique` (partial, not null)    |
| One live order per booking                | `payments_booking_live_unique` (partial, status not failed) |
| One order reference per provider          | `payments_provider_order_unique`                            |
| One refund reference per provider         | `payments_provider_refund_unique` (partial, not null)       |
| Claimable refunds sweep                   | `payments_refund_sweep_idx` (partial, captured & required)  |
| Stuck-`created` payment reconciliation    | `payments_stuck_created_sweep_idx` (partial, unflagged)     |
| Webhook idempotency check                 | `webhook_events_provider_event_unique`                      |
| Webhook retry sweep                       | `webhook_events_unprocessed_idx` (partial)                  |
| Due reminders for the jobs sweep          | `reminders_due_idx` (partial, unsent and unfailed)          |
| Reminders of a booking                    | `reminders_booking_type_unique` (leading column booking_id) |
| Expired rate-limit window pruning         | `rate_limit_buckets_window_started_idx`                     |

Twenty-two committed migrations replay in order onto an empty database. `0005` and `0009` are
hand-written SQL inside drizzle-kit custom migrations, because Drizzle cannot model exclusion
constraints;
drizzle-kit diffs snapshots rather than the live database, so later generates neither rewrite
nor drop it, and the migrate-only workflow keeps that safe. The `drizzle/` folder is committed
in full and nothing inside it is ignored, because migrations must be tracked. Its generated
SQL and snapshots are excluded from ESLint and Prettier as build output.

Verified against PostgreSQL 17.12: the full chain replayed onto a freshly created database,
then acceptance probes — concurrent same-slot inserts (one winner, 23P01), the slot freed after
expiry and after cancellation, duplicate reminder and replayed webhook event rejected (23505),
and the hold invariant in both directions (23514). The availability model was verified the same
way, driving the owner's server actions against a live database: two non-overlapping blocks on
one date both persisted, an overlapping third came back as a field-level validation error with
the row count unchanged, raw inserts that bypassed every layer above the database still failed
with 23P01, 23505 and 23514, a signed-out caller was redirected by all eight actions, a signed-in
stranger was denied by all eight, and the same wall-clock hours mapped to instants exactly one
hour apart on either side of a real DST transition.

## Tests

`npm test` runs the acceptance suite in `tests/` with the test runner built into Node 20, so there
is no test framework to install. It prints one TAP line per case and exits non-zero if any fails.

Before the runner starts, npm runs `pretest`, which asks the database one question and stops the
suite if the answer is no. A database that is missing, unreachable or unmigrated therefore produces
**one sentence on stderr and a non-zero exit** — for example:

```
database: The database at localhost:5432/slotsync has no migrations applied. Run npm run db:provision to install PostgreSQL, recreate the database and apply every migration.
```

The runner never starts, so there is no TAP output, no stack trace and no failure per file. The
sentence names the fix rather than the symptom, and it never mentions a variable it was not asked
about: the check reads `process.env.DATABASE_URL` directly instead of the validated environment,
whose own error would list the Clerk keys beside it and read like a missing API key. Any password
in a connection error is replaced with `<credentials>` before it reaches the output. The harness
keeps the same check per file, so running one file directly (`node --test tests/slots.test.cjs`)
is answered the same way.

| File                                            | What it covers                                                                                                                                                                                                                                        |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/availability.test.cjs`                   | Overlapping blocks, closed dates in both directions, the database constraints underneath them, and weekly hours across a daylight saving transition.                                                                                                  |
| `tests/services.test.cjs`                       | Creating, updating and toggling a service, the currency code a write is held to, and the owner read path.                                                                                                                                             |
| `tests/slots.test.cjs`                          | The slot grid, which window applies, what blocks a slot, daylight saving in both directions, the two guards, and the grid predicate the page asks.                                                                                                    |
| `tests/access.test.cjs`                         | A signed-out caller, a signed-in stranger and the owner, on every action.                                                                                                                                                                             |
| `tests/accessibility-visual.test.cjs`           | Built-CSS contrast, non-text focus indicators and keyboard control counts across rendered booking pages.                                                                                                                                              |
| `tests/booking-cancellation.test.cjs`           | Confirmed-booking cancellation, immediate slot release, `payments -> bookings` lock ordering, concurrent webhook races, owner actions, idempotency and provider retry recovery.                                                                       |
| `tests/booking.test.cjs`                        | The page's one read: what it offers, what it decides, how many times it touches the clock and the settings row, a stored row it cannot grid, and a price it cannot format.                                                                            |
| `tests/page-state.test.cjs`                     | The page's one decision as a pure function, so every state it can name is reachable from a plain object. No database.                                                                                                                                 |
| `tests/state-copy.test.cjs`                     | The sentences: no two states share one, a closed date is not an unoperated weekday, and none promises a booking. No database.                                                                                                                         |
| `tests/book.test.cjs`                           | The public link: every way it can be wrong comes back as an answer rather than a throw. No database.                                                                                                                                                  |
| `tests/time.test.cjs`                           | The timezone boundary, and that the answer depends on the zone asked about, never on the zone the process runs in. No database.                                                                                                                       |
| `tests/format.test.cjs`                         | Money from integer minor units and durations as text, pinned to a locale rather than to the machine's ICU data, plus every code `Intl` supports and the ones it does not. No database.                                                                |
| `tests/dates.test.cjs`                          | Calendar-string arithmetic: the weekday of a date and the days either side of it. No database.                                                                                                                                                        |
| `tests/preflight.test.cjs`                      | The gate before the suite, spawned as a child process: one sentence, a non-zero exit, no stack trace, no variable it was not asked about, no password.                                                                                                |
| `tests/booking-row.test.cjs`                    | A newly created hold starts with all contact columns NULL; confirmation requires customer details, and the pay path stores them before provider checkout.                                                                                             |
| `tests/db-errors.test.cjs`                      | The two bookings constraints as the write errors see them, and what the classifier was already doing.                                                                                                                                                 |
| `tests/hold-duration.test.cjs`                  | `HOLD_MINUTES` as the one place a hold's length is named, the boundary at which a hold stops being one, and a source scan that fails if any file outside the schema reads `hold_minutes`.                                                             |
| `tests/hold.test.cjs`                           | The hold: which dates it locks, two holds that contend, a hold that happens and one that does not, a token already used, how the write path runs, and both races driven eight at a time.                                                              |
| `tests/hold-action.test.cjs`                    | The public hold action: a form that holds a time, one that is refused, one this page could not have sent, and what the action is not.                                                                                                                 |
| `tests/hold-page.test.cjs`                      | The hold's own page: the state a hold is in, an address that is not an identifier, what the read costs, and that the page has no client half.                                                                                                         |
| `tests/hold-release.test.cjs`                   | Letting a hold go: the statement that does it, the answer it gives, the day afterwards, the form and the control the card carries.                                                                                                                    |
| `tests/checkout-script.test.cjs`                | The hosted checkout script's loading, retry and failure states.                                                                                                                                                                                       |
| `tests/customer.test.cjs`                       | Customer name, email and phone validation and normalization.                                                                                                                                                                                          |
| `tests/pay-action.test.cjs`                     | Public pay-action validation, field-specific refusal, stored customer details, provider order outcomes and the order rate-limit refusal.                                                                                                              |
| `tests/pay-page.test.cjs`                       | The pay form and the hosted checkout control, including its no-network failure and retry.                                                                                                                                                             |
| `tests/pay-submission.test.cjs`                 | The short-lived, HTTP-only, hold-scoped cookie for invalid form values; no PII in the URL.                                                                                                                                                            |
| `tests/payment-confirmation.test.cjs`           | Atomic capture, booking transition, replay, concurrency and late-payment refund-required state.                                                                                                                                                       |
| `tests/payment-return.test.cjs`                 | Return-page copy selected from persisted booking and payment state, not URL parameters.                                                                                                                                                               |
| `tests/payment-webhooks.test.cjs`               | Both public webhook routes: raw-byte signature checks, bad-delivery no-writes, capture and ignored events.                                                                                                                                            |
| `tests/payments-config.test.cjs`                | Provider configuration validation and lazy construction without leaking credential values.                                                                                                                                                            |
| `tests/payments-orders.test.cjs`                | Order claims, concurrent requests, commit-before-provider-call, retry and stored service amount/currency.                                                                                                                                             |
| `tests/payments-refunds.test.cjs`               | Claim-then-call full refunds, 60-second lease expiry, `${id}:${attempt}` idempotency keys, synchronous/pending/refused outcomes and `sweepRequiredRefunds`.                                                                                           |
| `tests/payments-schema.test.cjs`                | Payment, refund and webhook schema, check invariants, unique constraints and their exact names.                                                                                                                                                       |
| `tests/provider-contract.test.cjs`              | Shared provider contract for order and refund fields, results, webhook verification and normalized events.                                                                                                                                            |
| `tests/rate-limit.test.cjs`                     | Shared PostgreSQL `rate_limit_buckets` store (`0017`), `20`/`600s` public and `60`/`600s` owner budgets, expired-window pruning, >256-key retention, concurrent `Promise.all` atomicity, and webhook exemption.                                       |
| `tests/razorpay.test.cjs`                       | Razorpay order and refund wire requests, response mapping and exact raw-body webhook verification.                                                                                                                                                    |
| `tests/routing.test.cjs`                        | Currency and stored-name provider selection, trimming and casing, and typed refusal before any provider transport call.                                                                                                                               |
| `tests/stripe.test.cjs`                         | Stripe Checkout and Refunds wire requests (`Idempotency-Key`, `Stripe-Version`) and timestamped `Stripe-Signature` verification.                                                                                                                      |
| `tests/transport.test.cjs`                      | Injected HTTP transport behavior, timeouts and provider error mapping.                                                                                                                                                                                |
| `tests/owner-bookings.test.cjs`                 | Bounded owner bookings list (`today..+14d`, 50-row cap, total count, `customerName`-only SQL projection, rejected PII query params) and full single-booking detail reads.                                                                             |
| `tests/dashboard-bookings-page.test.cjs`        | Rendered `/dashboard` owner shell, GET filters, 50-row pagination, `refund_required` badge, detail links and PII exclusion from list markup, URLs and logs.                                                                                           |
| `tests/dashboard-booking-detail-page.test.cjs`  | Rendered `/dashboard/bookings/[id]` owner gate, 404 boundary, full customer PII on detail only, and live `cancelBooking` / `retryBookingRefund` forms leaving zero dead controls.                                                                     |
| `tests/dashboard-availability-page.test.cjs`    | Rendered `/dashboard/availability` weekly hours editor, split open exception blocks, full-day closures, DST missing/ambiguous time notices and removals.                                                                                              |
| `tests/dashboard-services-page.test.cjs`        | Rendered `/dashboard/services` create/edit/toggle forms, validation refusals, and per-service warning banners for unformattable currencies and off-grid durations.                                                                                    |
| `tests/dashboard-accessibility-visual.test.cjs` | Dark and light built-CSS WCAG AA contrast ratios, single `<h1>`, 1-to-1 `<label>` associations and sequential keyboard focus across every `/dashboard` route and state.                                                                               |
| `tests/reminders-schema-config.test.cjs`        | Optional Resend and WhatsApp (`v26.0`) env validation, reminder lead/lease/batch constants, migration `0015`, `reminders_due_idx`, and PostgreSQL `reminders_outcome_invariant` checks.                                                               |
| `tests/reminder-contract.test.cjs`              | Shared `ReminderChannel` contract across fake, Resend, and WhatsApp Cloud implementations, failure mapping, PII non-echoing, and negative-control contract probes.                                                                                    |
| `tests/email-reminders.test.cjs`                | `ResendEmailProvider` lazy credential checks, `POST https://api.resend.com/emails` wire format, `Idempotency-Key`, business-TZ formatting, HTML escaping, and status mapping.                                                                         |
| `tests/whatsapp-reminders.test.cjs`             | `WhatsAppReminderProvider` lazy credential checks, Graph `v26.0` template wire format, E.164 recipient normalization, 4-parameter sanitization, and PII-free Graph error mapping.                                                                     |
| `tests/reminder-scheduling.test.cjs`            | Dual-channel (`email` + `whatsapp`) confirmation scheduling lead windows (`24h`, `60m..24h`, `<60m` skip), webhook replay idempotency, and cancellation unsent cleanup vs sent preservation.                                                          |
| `tests/reminder-dispatch.test.cjs`              | Two-transaction `SKIP LOCKED` claim lease, dual-channel sweep isolation, concurrent double-sweep deduplication, retryable `5xx`/`429`/timeout replay, `REMINDER_MAX_ATTEMPTS`, and unconfigured skip safety.                                          |
| `tests/jobs-schema-config.test.cjs`             | Scheduled-job cadences, 30-minute `STUCK_CREATED_PAYMENT_AGE_MS` floor, migration `0016` (`payments_stuck_created_sweep_idx`, `payments_attention_invariant`), and attention-flag clearing on late capture or fail.                                   |
| `tests/jobs-reconciliation.test.cjs`            | Stuck-`created` payment flagging (`>=30m` ended holds vs `<30m` Checkout floor vs live holds), never-confirms invariant, concurrent `SKIP LOCKED` deduplication, and `sweepWebhookRetries`.                                                           |
| `tests/jobs-scheduler.test.cjs`                 | Unified `runScheduledSweeps` pass across all four sweeps, PII-free structured logs, second-run no-op idempotency, multi-instance `Promise.all` + `pg_try_advisory_xact_lock` contention, and `scripts/run-jobs.mjs --once`.                           |
| `tests/logger.test.cjs`                         | Structured single-line JSON logger (`src/lib/logger.ts`), recursive PII/secret/raw-body/IP redaction, CRLF neutralization, webhook rejection logging, and sole-`console.*` source scan.                                                               |
| `tests/env-audit.test.cjs`                      | Bidirectional `.env.example` <-> `src/config/env.ts` parity, verbatim placeholder rejection without echoing secrets, zero live-key check, and `process.env` reader scan.                                                                              |
| `tests/docker.test.cjs`                         | `GET /api/health` (`200`/`503`, `no-store`, zero detail leakage, Clerk matcher bypass), standalone compiled `migrate.mjs` & `run-jobs.mjs` without `src/` or `typescript`, and `Dockerfile` / `.dockerignore` / `compose.yaml` hardening invariants.  |
| `tests/support/`                                | The TypeScript loader, the pretest gate and the shared helpers: statement and clock-read counting, source inspection, rendered-markup streaming, visual/keyboard accessibility checks, the harness, and the in-flight measurement the race cases use. |

### What the suite needs

A running PostgreSQL with every migration applied, and a `.env`:

```bash
npm run db:migrate
npm test
```

The script loads `.env` itself through `--env-file-if-exists`, so no wrapper is involved. A missing
`.env` produces the same `EnvironmentError` message the application gives, rather than a Node error
about a file it could not open. `--test-concurrency=1` runs the files one at a time, because they
share one database.

The top-level test files in `tests/*.test.cjs` run sequentially (`--test-concurrency=1`) because database-backed cases share one database.
Pure modules, request-boundary stubs and source checks run without writing application rows; the
service and route suites use the shared harness, which clears its fixture tables before and after each
case. Payment cases exercise `payments` and `webhook_events` alongside bookings, while `preflight`
spawns the gate as a child process and checks failure messages without requiring payment credentials.
The test harness uses synthetic provider transports and webhook secrets, so the whole suite runs
without real Razorpay or Stripe keys. **Point the suite at a development database only.**

### What is stubbed

Two module specifiers, both because they only behave inside a Next.js request:

- `@clerk/nextjs/server`, to say who is signed in. Testing the stranger path against the real Clerk
  would mean creating a second user, and the owner account is not to be modified.
- `next/cache`, to record the paths a successful write revalidates. `revalidatePath` throws
  `Invariant: static generation store missing` when there is no request scope.

Nothing else is replaced. The Zod schemas, the service rules, the query layer, the owner rule and
PostgreSQL itself are the real modules, and `tests/access.test.cjs` asserts that those two are the
only specifiers intercepted, so a stub that silently stops being used fails the suite.

### How the tests load TypeScript

The suite is CommonJS and the source is TypeScript, which Node 20 cannot load on its own. Rather
than add a dependency, `tests/support/load-typescript.cjs` transpiles each `.ts` file as it is
required, using the `typescript` compiler already pinned for `typecheck`, and resolves the `@/`
alias exactly as `tsconfig.json` does. Types are erased rather than checked, so `npm run typecheck`
stays the only type gate; the suite cannot pass while the source fails to compile.

`verify` deliberately does not run `test`: it has to pass on a machine with no database, since it
checks formatting, lint, types and the build.

**`npm run ci` is the definition of done** — `verify` and then `test`, in that order, so a change
cannot be called finished on a build that never ran the suite, or on a suite that never met the
gate. It needs a provisioned database and a filled-in `.env`, because `npm test` does; `pretest`
runs first and stops the whole command with one sentence if the database is missing, unreachable or
unmigrated, so `ci` fails for that reason without a stack trace and without starting the runner.
`npm ci` remains npm's clean install from the lockfile — the gate is `npm run ci`, and the two are
not interchangeable.

## Toolchain notes

TypeScript is pinned to 6.0.3 exactly. TypeScript 7 is stable and Next.js 16.4 supports it for
type checking, but it ships no JavaScript compiler API, and typescript-eslint requires
TypeScript below 6.1.0. Linting runs before every commit, so the project stays on the newest
version the whole toolchain accepts.

Node.js 20.9.0 or newer is required, matching the Next.js 16 runtime floor and the
`@types/node` major. The floor is enforced rather than advisory: `.npmrc` sets `engine-strict=true`,
so an older Node fails `npm ci` and `npm install` instead of warning and continuing. It is the same
range `next@16.4.6` declares in its own `package.json` — both read `>=20.9.0` — so the application
cannot require a Node the framework does not, and raising one means raising the other deliberately.

### Cache Components

`next.config.ts` keeps Next 16.4's `cacheComponents` flag on (the template default). `npm run
verify` — the whole gate, `format:check`, `lint`, `typecheck` and `build`, in one command —
exits 0 on a clean checkout with only `.env.example` present, and the build prerenders `/` and
`/_not-found` as static routes with zero warnings; `/book`, `/dashboard`, `/dashboard/availability`, `/dashboard/bookings/[id]`,
`/dashboard/services`, and `/sign-in/[[...sign-in]]` build as **◐ Partial Prerender**, their shells
static and their content streamed per request. `/book` has to be one: it reads `searchParams`, and a route that answers a
link cannot be a route that was rendered before the link existed.
Under Cache Components the route-level
`loading.tsx` becomes a streamed prerender boundary: the first markup carries its fallback and
the resolved content follows in the same HTML document, swapped in by an inline script during
parsing. Measured in a browser, the landing page is already complete at `domcontentloaded`
(heading present, no `aria-busy` node left) with no extra request, and the 404 document
prerenders its full content. The one semantic difference: clients without JavaScript keep the
loading state instead of the resolved content.

Two rules from Clerk's rendering-modes guide shape the owner routes. A page that gates its whole
render with `auth.protect()` keeps calling it at the top level and gets a `loading.tsx` beside it,
so only the layout and the fallback prerender — which is exactly `src/app/dashboard/`. And
`<SignIn />` reads the URL through `usePathname()` even when a `path` prop is passed, so it needs
a `<Suspense>` boundary on its catch-all route; `src/app/sign-in/[[...sign-in]]/page.tsx` wraps it
in one whose fallback reuses the `Skeleton` + `aria-busy` idiom. `UserButton` is not in that list
and needs no boundary of its own, which is why there is no wrapper component around it.
