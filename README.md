# SlotSync

**Self-hosted appointment booking for a single business: customers see live availability, hold a time, pay online and get reminders, while the owner runs everything from a private dashboard.**

SlotSync is a full-stack web application built with Next.js, TypeScript and PostgreSQL. It is a complete booking system for one business with one owner, such as a studio, clinic, salon or private practice. Customers use a public page to choose a service, reserve a time, pay for it and receive reminders. The owner signs in to a private dashboard to set opening hours, manage the services on offer, and handle bookings, cancellations, refunds and exports. You run it on your own infrastructure, so the business keeps its data. Clerk is required for owner sign-in; payments (Razorpay or Stripe) and reminders (email or WhatsApp) are optional and can be switched on later.

<p align="center">
  <img src="docs/screenshots/landing-dark.png" alt="SlotSync landing page in the default dark theme" width="100%">
</p>

## Contents

- [What SlotSync does](#what-slotsync-does)
- [Tech stack](#tech-stack)
- [Screenshots](#screenshots)
- [Installation](#installation)
- [Environment variables](#environment-variables)
- [Scripts](#scripts)
- [Project structure](#project-structure)
- [How it works](#how-it-works)
- [Testing](#testing)
- [Deployment](#deployment)
- [Security](#security)
- [Scope and limitations](#scope-and-limitations)
- [Contributing](#contributing)
- [License](#license)

## What SlotSync does

SlotSync is a complete booking system for **one business with one owner**: a studio, clinic, salon or
private practice. It replaces the "message us to book" loop with a public page that shows real
availability, takes payment and sends reminders, plus a private console for the person running it.

**For customers**

- **See what is actually free.** A 14- or 30-day availability calendar shows open, busy and closed
  days at a glance. Every time is shown in the business's timezone, with a toggle for the visitor's
  own.
- **Hold a time before paying.** Choosing a slot reserves it for 10 minutes while they enter their
  details, so two people can never buy the same time.
- **Pay on a hosted checkout page.** INR goes through Razorpay and every other currency through
  Stripe. A booking is confirmed only when a signed webhook from the provider says the payment was
  captured.
- **Get reminded automatically.** Email (Resend) and WhatsApp (Meta Cloud API) reminders go out 24
  hours or 1 hour before the appointment.
- **Keep the date.** The booking page offers a one-click calendar (`.ics`) download and a shareable
  link.

**For the owner**

- **Set the schedule once.** Weekly hours plus per-date exceptions such as split shifts and full-day
  closures, stored in the business's timezone with daylight-saving edge cases handled explicitly.
- **Manage the catalogue.** Services with duration, buffer time, price and currency. Retiring a
  service hides it from the public page without losing its history.
- **Run the day from one screen.** A bookings list with filters, today's agenda, revenue and volume
  trends, a conversion funnel, the service mix and a peak-hours heatmap.
- **Fix things in a click.** Cancel a booking (the slot is freed and a full refund starts), retry a
  failed refund or reminder, create or reschedule a booking by hand, keep private notes, and clear
  out unpaid expired holds.
- **Export the data.** CSV and calendar (`.ics`) downloads for any date range.
- **Stay in control.** Invite-only sign-in, a single owner email, per-address rate limits, logs with
  personal data redacted, and no customer details sent to payment providers.

**How a booking happens**

1. The customer opens `/book`, picks a service and a date, and submits a time.
2. SlotSync writes a 10-minute hold. The time leaves the grid immediately.
3. On the hold page they enter their name, email and phone, then pay on Razorpay or Stripe.
4. The provider's signed webhook confirms the booking and the customer lands on a confirmation page.
5. Reminders are scheduled and the appointment appears on the owner's dashboard.

If a payment arrives after the hold has lapsed, it is recorded and refunded automatically, and the
time stays free.

## Tech stack

| Layer           | Choice                                                                                                                      |
| --------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Framework       | Next.js 16 (App Router, React 19, Server Components and Server Actions, partial prerendering)                               |
| Language        | TypeScript 6 in strict mode                                                                                                 |
| UI              | Tailwind CSS 4, shadcn/ui on Radix, Lucide icons, Recharts, Motion, Sonner toasts, next-themes (dark by default)            |
| Database        | PostgreSQL 17 with Drizzle ORM: 22 SQL migrations and 9 tables                                                              |
| Validation      | Zod 4                                                                                                                       |
| Authentication  | Clerk, with an invite-only instance and a single owner                                                                      |
| Payments        | Razorpay for INR and Stripe for every other currency, called over plain HTTP with no provider SDKs                          |
| Reminders       | Resend for email, Meta WhatsApp Cloud API v26.0 for WhatsApp                                                                |
| Background jobs | In-process scheduler plus an `npm run jobs` worker, coordinated with PostgreSQL advisory locks and `FOR UPDATE SKIP LOCKED` |
| Testing         | Node's built-in test runner (65 files against a real database) and k6 for load testing                                      |
| Tooling         | ESLint 10, Prettier, Docker and Docker Compose                                                                              |

## Screenshots

Everything below comes from a local demo database seeded with `npm run demo`. The two checkout
screens are Stripe's own hosted pages in test mode; every other screen is served by SlotSync.

### Landing page, dark theme

<img src="docs/screenshots/landing-dark.png" alt="The landing page in the dark theme, with the hero text on the left and an interactive booking preview on the right" width="100%">

This is the public home page at `/`, and the front door for customers. It explains what the business offers and gives two ways in: "Book an appointment" for the public booking page, and "Operator console" for the owner's dashboard. The card on the right is an interactive preview of the three booking stages (pick a time, timed hold, confirmed) built from sample data, so clicking through it does not create a booking. The "How booking works" strip underneath repeats those three steps for visitors who prefer to read. The page needs no sign-in and is prerendered, so it appears immediately. Dark is the default theme.

### Landing page, light theme

<img src="docs/screenshots/landing-light.png" alt="The same landing page in the light theme" width="100%">

The same page with the light palette, reached from the theme toggle in the header. The choice is remembered in the browser, and the system setting is ignored so the page never flashes between themes while it loads. Every screen in the application, from the booking page to the owner dashboard, uses the same two palettes, and text and focus colours are measured against WCAG AA contrast in both.

### Public booking page

<img src="docs/screenshots/booking-page.png" alt="The public booking page showing the service picker and the availability calendar" width="100%">

This is the page customers use to book, at `/book`. No account is needed, and the whole state of the page lives in the URL (`/book?service=…&date=…`), so a link can be shared, bookmarked or reloaded and shows the same day.

- **Header.** The business name, its timezone and a three-step progress indicator: choose time, hold and pay, confirmation.
- **Announcement.** The banner is the owner's message, set in Settings.
- **Shortcut bar.** "Next open" jumps to the earliest free time, "Best day" jumps to the day with the most free times, the timezone button shows times in the visitor's own zone, ".ics" downloads a tentative calendar entry for the earliest opening, and "Share" copies a link to the current service and day. The address and phone number come from Settings.
- **Service picker.** Every active service with its description, duration and price. Choosing one adds it to the URL.
- **Availability calendar.** The next 14 or 30 days, one tile per day, coloured by status (no booking period, booked, cancelled, taken or locked) with the number of free times.

Once a service and a day are chosen, the page adds a month navigator and the list of free times. Submitting a time creates the hold.

### Hosted checkout

<img src="docs/screenshots/checkout.png" alt="Stripe's hosted checkout page for a Deep Tissue Therapy booking" width="100%">

This is Stripe's own checkout page, not a page served by SlotSync. On the hold page the customer enters their name, email and phone and presses "Continue to payment"; that form charges nothing, it only collects the three details the business needs. The application then creates the order on the server and sends the browser here. With Razorpay, checkout opens in a modal on the hold page instead.

The amount, currency and service name come from the service record in the database, and nothing the browser sends can change them. The customer types their email and card details directly into Stripe, so card data never reaches SlotSync, and the application sends the provider no customer name, email or phone, only the booking id. In this screenshot Stripe also offers a choice of currency. Leaving the page returns the customer to their hold, which is still running.

### Payment submitted

<img src="docs/screenshots/checkout-paid.png" alt="Stripe's checkout page after the payment was submitted" width="100%">

The same Stripe page just after the customer pressed Pay; the button shows a check mark while Stripe processes the charge. This screen is not proof of payment. SlotSync confirms the booking only when Stripe's signed webhook arrives and matches the stored order, amount and currency, and only then is the browser sent to the return page. If the hold lapsed before the payment was captured, the payment is recorded and refunded automatically and the time stays free.

### Booking confirmed

<img src="docs/screenshots/payment-confirmed.png" alt="The payment confirmed page with the third step of the progress indicator active" width="100%">

This is the page at `/book/return/[id]` that the payment provider sends the customer back to. It shows the third step of the progress indicator and a single status card. The page reads the booking and payment rows from the database and nothing else, so no URL parameter can change what it says.

It has five possible states: confirmed, confirming (the provider captured the payment but the webhook has not been processed yet), refunded, refund required, and no payment recorded. Only the last one offers a link back to the booking page. Its purpose is to tell the customer the truth about their booking, whichever way the payment went.

### Owner dashboard: bookings

<img src="docs/screenshots/dashboard-bookings.png" alt="The owner dashboard with revenue, refund counters, a revenue chart, a conversion funnel, the service mix and a peak-hours heatmap" width="100%">

This is the home page of the owner console at `/dashboard`, and the page the owner opens most often. Access is limited to the single owner email.

- **Header.** The business name, the "Accepting bookings" status, the business timezone, a command palette (⌘K or Ctrl+K), a button that copies the public booking link, the theme toggle and the account menu.
- **Today strip.** How many bookings are confirmed today, how many holds are active, how many refunds need action, and the next confirmed appointment.
- **Counters.** Captured revenue, pending refunds, refunds that need a retry, and stuck orders (payments created more than 30 minutes ago on a hold that has ended).
- **Charts.** For the selected date range: settled revenue and volume, the conversion funnel, the service mix and a peak-hours heatmap.

Further down are tools to add a booking by hand and clear unpaid expired holds, a filter by date range and status with CSV and calendar exports, and the paginated bookings list. The list shows customer names only; email addresses and phone numbers appear on the individual booking page.

### Owner dashboard: availability

<img src="docs/screenshots/dashboard-availability.png" alt="The availability page with a weekly capacity chart, the weekly hours editor and the date exceptions form" width="100%">

This is where the owner decides when the business is open, at `/dashboard/availability`. The chart at the top shows the open hours and the number of bookable grid slots for each weekday, with a summary of open weekdays, weekly hours, the grid step and scheduled exceptions.

Under "Weekly hours", each weekday has an "Open" checkbox and opening and closing times in 24-hour format. These are wall-clock times in the business timezone, and an unchecked day is closed. Under "Date exceptions", a specific date can be given its own opening hours (more than one block, so a morning and an afternoon can be set separately) or be closed all day; the list below shows every scheduled exception with Edit and Remove. Overlapping blocks and daylight-saving gaps are refused with a message on the field, so a mistake never reaches the public page.

### Owner dashboard: services

<img src="docs/screenshots/dashboard-services.png" alt="The services page with the add-a-service form and the service catalogue" width="100%">

This is the catalogue customers see on the booking page, at `/dashboard/services`. "Add a service" takes a name, an optional description, a duration that must be a multiple of the slot interval, a buffer after the appointment, a price in minor units (paise or cents) and a three-letter currency code, plus a checkbox to offer it immediately.

The catalogue then lists every service, active and retired, with its price, duration, buffer and booking count. Each card can be edited in place, retired from the public page without losing its history, or deleted if it has no bookings. A warning appears on any service whose currency code cannot be formatted or whose duration does not fit the slot grid.

### Owner dashboard: settings

<img src="docs/screenshots/dashboard-settings.png" alt="The settings page with summary cards and the required settings form" width="100%">

This is the business profile and the set of rules the booking flow follows, at `/dashboard/settings`. The four cards at the top summarise whether the studio is open or paused, the slot grid and reservation hold, the payment region, and how many payment providers and reminder channels are configured.

"Required settings" holds the business name, the timezone, the payment region (India or Worldwide, which sets the default currency), the slot interval and the reservation hold. Until these are saved, the public booking page shows "Not booking yet" instead of times.

"Optional settings" covers pausing new bookings with a message, the tagline, address, contact details, announcement banner, cancellation policy, the 12- or 24-hour clock, the minimum notice and booking horizon, and switches for the availability calendar, the visitor timezone toggle and the two reminder channels. Below the form, an Integrations card shows whether Stripe, Razorpay, email and WhatsApp are configured, and a Maintenance sweeps card runs the background jobs by hand.

## Installation

### Prerequisites

| Requirement   | Version                 | Notes                                                                   |
| ------------- | ----------------------- | ----------------------------------------------------------------------- |
| Node.js       | 20.9.0 or newer         | Enforced at install time, because `.npmrc` sets `engine-strict=true`    |
| npm           | Ships with Node         | The lockfile is npm's, so `npm ci` installs exactly the pinned versions |
| PostgreSQL    | 17 (developed on 17.12) | Must allow the `btree_gist` extension, which migration `0005` enables   |
| Clerk account | Free tier is enough     | Needed to serve the app, because owner sign-in runs through Clerk       |

### Quick start

```bash
# 1. Get the code and install the pinned dependencies
git clone https://github.com/your-username/slotsync.git
cd slotsync
npm ci

# 2. Create your environment file, then fill in DATABASE_URL, the two Clerk keys and OWNER_EMAIL
cp .env.example .env

# 3. Apply the database migrations
npm run db:migrate

# 4. Start the development server
npm run dev
```

Open http://localhost:3000. The public booking page is at `/book` and the owner console at
`/dashboard`.

On a Linux machine with no PostgreSQL yet, `npm run db:provision` installs it, creates the role and
database from `DATABASE_URL`, and applies every migration in one command.

`npm run db:migrate` runs through drizzle-kit, which validates the whole `.env` first, so fill in
the Clerk values before running it. `npm run db:migrate:prod` is the lighter alternative and needs
only `DATABASE_URL`.

### Set up the owner account

1. Create a free account at [dashboard.clerk.com](https://dashboard.clerk.com) and create an
   application.
2. Copy the **Publishable key** and the **Secret key** into `.env` as
   `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY`.
3. Open **Access mode** and set it to **Invite-only**, so nobody can create an account on their own.
4. Under **Users**, create the owner with the email address you will sign in with.
5. Set `OWNER_EMAIL` in `.env` to that exact address.

Do not run `npx clerk@latest init`. This repository is already wired for Clerk.

### First run

1. Sign in at `/sign-in`.
2. In **Settings**, set the business name, timezone, slot interval and payment region.
3. In **Availability**, add the weekly opening hours.
4. In **Services**, add at least one active service.
5. Visit `/book` to see the customer side.

To explore a populated system, run `npm run demo`. It seeds a realistic studio with services,
hours, bookings, payments and reminders. It clears the tables first, so only run it against a
development database.

## Environment variables

`.env.example` documents every variable. Copy it to `.env`, which git ignores, and fill in the
values.

**Required**

| Variable                            | Description                                                                                                                                    |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                      | PostgreSQL connection string, for example `postgresql://user:password@localhost:5432/slotsync`. Managed hosts usually need `?sslmode=require`. |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Clerk publishable key (`pk_test_…` or `pk_live_…`). Safe to ship to the browser.                                                               |
| `CLERK_SECRET_KEY`                  | Clerk secret key (`sk_test_…` or `sk_live_…`). Server only, never committed.                                                                   |
| `OWNER_EMAIL`                       | The one email address allowed into `/dashboard`. It must match the owner's primary email in Clerk.                                             |

**Optional**

| Group              | Variables                                                                                                                                                                                                           | Notes                                                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Payments           | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`                                                                                                                                                 | INR checkout. The webhook secret is the value you choose when registering the webhook, not the key secret.                          |
| Payments           | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PUBLISHABLE_KEY`                                                                                                                                              | Every other currency. Checkout is fully hosted, so the publishable key is accepted but never read.                                  |
| Payments           | `APP_URL`                                                                                                                                                                                                           | Public origin with no trailing slash, such as `https://booking.example.com`. Both providers need it for redirects and webhook URLs. |
| Email reminders    | `RESEND_API_KEY`, `REMINDER_FROM_EMAIL`                                                                                                                                                                             | Needs a verified sending domain in Resend.                                                                                          |
| WhatsApp reminders | `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TEMPLATE_NAME`, `WHATSAPP_TEMPLATE_LANGUAGE`                                                                                                         | A Meta System User token and an approved utility template with four body parameters.                                                |
| Background jobs    | `ENABLE_BACKGROUND_JOBS`                                                                                                                                                                                            | `true` runs the maintenance sweeps inside the web process, `false` leaves them to `npm run jobs`.                                   |
| Clerk routing      | `NEXT_PUBLIC_CLERK_SIGN_IN_URL`, `NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL`, `NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL`, `NEXT_PUBLIC_CLERK_KEYLESS_DISABLED`, `NEXT_PUBLIC_CLERK_TELEMETRY_DISABLED` | Read by Clerk itself. The values in `.env.example` are the intended ones.                                                           |

Values are validated with Zod in `src/config/env.ts` the first time they are read, and unedited
placeholders are rejected by name. Payment and reminder credentials are optional: the app builds,
tests and runs without them, and only the feature that needs a missing key fails.

## Scripts

| Command                                               | What it does                                                                    |
| ----------------------------------------------------- | ------------------------------------------------------------------------------- |
| `npm run dev`                                         | Development server with fast refresh on http://localhost:3000                   |
| `npm run build`, then `npm start`                     | Production build and server                                                     |
| `npm test`                                            | Acceptance suite against a real PostgreSQL database                             |
| `npm run verify`                                      | Format check, lint, type check and production build, with no database or `.env` |
| `npm run ci`                                          | `verify` followed by `test`: the definition of done for a change                |
| `npm run demo`                                        | Seed a realistic demo business, schedule, bookings, payments and reminders      |
| `npm run jobs`                                        | Run the background sweeps, or a single pass with `npm run jobs -- --once`       |
| `npm run db:provision`                                | Install and configure local PostgreSQL, then apply every migration (Linux)      |
| `npm run db:migrate`, `npm run db:migrate:prod`       | Apply the committed migrations                                                  |
| `npm run db:generate`                                 | Generate a migration after editing `src/db/schema/`                             |
| `npm run db:studio`                                   | Browse the schema in Drizzle Studio                                             |
| `npm run test:k6`, `npm run test:k6:10k`              | 1,000 or 10,000 concurrent users race for one seat                              |
| `npm run lint`, `npm run format`, `npm run typecheck` | Code quality checks                                                             |

## Project structure

```
src/
  app/          Routes, layouts, route handlers and server actions. Thin by design.
  components/   Composed UI, with the design-system primitives in components/ui/.
  services/     Business logic. The only layer that talks to the database.
  db/           Drizzle schema, queries and the connection module.
  validation/   Zod schemas for every external input.
  lib/          Shared utilities with no domain knowledge.
  config/       Constants and the validated environment.
drizzle/        22 SQL migrations and their snapshots.
tests/          Acceptance suite and helpers for the Node test runner.
demo-tests/     Demo-data seeder used by npm run demo.
load-tests/     k6 single-seat concurrency benchmark.
docs/           Architecture reference, deployment runbook, smoke checklists and screenshots.
```

Imports only point downward, and ESLint enforces it:

```
app  →  components  →  services  →  db  →  validation  →  lib, config
```

## How it works

A few decisions shape the whole codebase:

- **Double booking is impossible at the database level.** A PostgreSQL exclusion constraint
  (`bookings_no_overlap`) decides whether two bookings may overlap. Application code never
  re-implements that rule.
- **Holds are short-lived rows.** A hold is a `pending` booking with an expiry, written in one
  transaction under advisory locks. The next read of a day expires lapsed holds, so no scheduler is
  needed for a slot to come back.
- **Payments are claimed, then called.** The order is recorded and the transaction committed before
  the provider is contacted, so no database lock is held across a network call. Confirmation happens
  only on a signature-verified webhook, never on a redirect.
- **Refunds are full and idempotent.** A refund is claimed with a lease, sent with an idempotency
  key, and reconciled by webhook. A capture that arrives after its hold has lapsed is refunded
  automatically.
- **Reminders are claimed, not double-sent.** Due reminders are claimed with
  `FOR UPDATE SKIP LOCKED` and a 60-second lease, then dispatched with a provider idempotency key.
- **Personal data stays inside the app.** No customer name, email or phone is sent to a payment
  provider. Logs are single-line JSON with personal data, secrets, signatures and client addresses
  redacted, and contact details are rendered only on the owner's booking detail page.
- **Background work is safe to run twice.** Four sweeps (hold expiry, reminders, webhook and refund
  retries, stuck-payment reconciliation) coordinate through advisory locks and row-level leases, so
  several workers can run at once.

The exhaustive walkthrough, including the reasoning behind each decision, is in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Testing

- `npm run verify` checks formatting, linting, types and a production build. It passes on a clean
  checkout with no `.env` and no database.
- `npm test` runs 65 test files against a real PostgreSQL database with every migration applied.
  There is no test framework to install: it uses the runner built into Node. Point it at a
  development database only, because the suite writes to it.
- `npm run test:k6` drives 1,000 concurrent users at one seat and proves that exactly one booking
  wins and no overlap is written.
- `npm run ci` runs the gate and then the suite.

The provider suites use injected transports and synthetic credentials, so no Razorpay, Stripe,
Resend or Meta account is needed to run the tests.

## Deployment

The repository ships a multi-stage `Dockerfile` and a `compose.yaml` that runs PostgreSQL, a
one-shot migration container, the web server and the jobs worker from a single image:

```bash
POSTGRES_PASSWORD='<strong-db-password>' docker compose up -d --build --wait
```

The runtime image has no dev dependencies, runs as a non-root user and answers a database readiness
probe at `GET /api/health`. The full runbook, including reverse-proxy settings, webhook registration,
log alerts and rollback, is in [docs/deployment.md](docs/deployment.md).

## Security

- **Owner-only console.** The Clerk instance is invite-only, there is no sign-up route, and every
  owner page, server action and route handler calls `requireOwner()`, which compares the signed-in
  user's primary email with `OWNER_EMAIL`.
- **Verified webhooks.** Both payment webhooks check an HMAC-SHA256 signature over the raw request
  body with a constant-time comparison before anything is parsed or written.
- **Rate limiting.** Public hold and order actions are limited to 20 requests per 10 minutes per
  client address, and owner actions to 60, using counters in PostgreSQL that are shared across
  instances.
- **Hardened responses.** `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, a strict
  referrer policy and a restrictive permissions policy are set on every route.
- **Secrets stay in the environment.** `.env` is ignored by git, `.env.example` holds only
  placeholders, and validation rejects unedited placeholders by name.

If you find a security issue, please report it privately through a GitHub security advisory rather
than in a public issue.

## Scope and limitations

- One business, one owner and one shared calendar. There are no staff accounts or per-staff
  schedules.
- Refunds are always full refunds. Partial refunds are out of scope.
- Customers have no accounts. A booking link is the only way back to a booking.
- A booking that crosses local midnight can block times on the following day. This is a known
  limitation of the schema and is documented in the architecture reference.
- Razorpay cannot deliver webhooks to localhost, so its live flow needs a public HTTPS origin.

## Contributing

Issues and pull requests are welcome. Before opening a pull request:

1. Run `npm run ci`, which needs a PostgreSQL database and a filled-in `.env`.
2. Keep the import boundaries described in [Project structure](#project-structure).
3. Add or update a test for any behaviour change.

For larger changes, open an issue first so the approach can be discussed.

## License

No license has been chosen yet. Until a `LICENSE` file is added, the default is "all rights
reserved", so others cannot reuse the code. `package.json` keeps `"private": true`, which also
prevents an accidental publish to npm.
