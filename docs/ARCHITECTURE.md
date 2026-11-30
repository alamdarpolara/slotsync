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

