# Production Deployment, Webhook, Scheduler & Rollback Runbook

This runbook covers deploying SlotSync to staging or production, registering payment webhooks, running the background job sweeps alongside the web server, monitoring structured logs, and rolling back safely.

> **Credential policy:** Live Clerk, Stripe, Razorpay, Resend, and Meta WhatsApp credentials exist only in the target environment's secret store (never in git, `.env.example`, or CI logs). Live-provider smoke checklists live in [`docs/razorpay-smoke.md`](razorpay-smoke.md), [`docs/email-smoke.md`](email-smoke.md), and [`docs/whatsapp-smoke.md`](whatsapp-smoke.md).

---

## 1. Runtime & Database Prerequisites

1. **Node.js `>=20.9.0` and npm:** Enforced at install time via `engine-strict=true` in `.npmrc`. Install dependencies strictly from the lockfile with `npm ci`.
2. **PostgreSQL 17+:**
   - Must permit the `btree_gist` extension (enabled by migration `0005_bookings_no_overlap.sql` for the slot exclusion constraint).
   - Use TLS in managed environments (`?sslmode=require` on `DATABASE_URL`).
   - Enable automated daily backups / Point-in-Time Recovery (PITR) before accepting live bookings.
3. **Apply committed migrations (`0000`–`0021`, 22 migrations, 9 tables):**
   ```bash
   npm run db:migrate
   ```
   Never run `npm run db:push` against staging or production. Migrations replay deterministically onto `services`, `business_settings`, `weekly_hours`, `date_exceptions`, `bookings`, `payments`, `webhook_events`, `reminders`, and `rate_limit_buckets`.

---

## 2. Production Environment Variables

`next start` does **not** load `.env` automatically. Inject variables via your platform secret manager, container environment, or `systemd` `EnvironmentFile=` (mode `0600`). `src/config/env.ts` validates shapes on first read and rejects unedited `.env.example` placeholders (`YOUR_*`, `USER:PASSWORD@HOST`) without echoing secret values.

| Group              | Variables                                                                                                                                                                                                                                           | Production requirement                                                                                                                                                                                                                                         |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Core & Database    | `DATABASE_URL`, `NODE_ENV=production`, `ENABLE_BACKGROUND_JOBS`                                                                                                                                                                                     | `DATABASE_URL` required (PostgreSQL URL with TLS `postgresql://...`). Set `ENABLE_BACKGROUND_JOBS=false` on `web` containers when running a dedicated `jobs` worker (`compose.yaml` sets this automatically).                                                  |
| Clerk Owner Auth   | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `OWNER_EMAIL`                                                                                                                                                                              | Required. Production Clerk instance (`pk_live_<...>`, `sk_live_<...>`) configured in **Invite-only (`restricted`)** mode. Create the single owner user in Clerk and match its primary email in `OWNER_EMAIL`. Leave `NEXT_PUBLIC_CLERK_SIGN_UP_URL` **unset**. |
| Clerk Routing      | `NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in`, `NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL=/dashboard`, `NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL=/`, `NEXT_PUBLIC_CLERK_KEYLESS_DISABLED=true`, `NEXT_PUBLIC_CLERK_TELEMETRY_DISABLED=true` | Set at build and runtime so `next build` inlines the public paths cleanly.                                                                                                                                                                                     |
| Public Origin      | `APP_URL`                                                                                                                                                                                                                                           | Required once online payments are enabled. Exact public `https://` origin with **no trailing slash** (e.g. `https://booking.example.com`).                                                                                                                     |
| Stripe (non-INR)   | `STRIPE_PUBLISHABLE_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`                                                                                                                                                                              | Optional until charging non-INR services. Hosted Checkout uses `STRIPE_SECRET_KEY` (`sk_live_<...>`) and `STRIPE_WEBHOOK_SECRET` (`whsec_<...>`).                                                                                                              |
| Razorpay (INR)     | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`                                                                                                                                                                                 | Optional until charging INR services. `RAZORPAY_WEBHOOK_SECRET` is the endpoint secret chosen when registering the webhook, distinct from `RAZORPAY_KEY_SECRET`.                                                                                               |
| Email Reminders    | `RESEND_API_KEY`, `REMINDER_FROM_EMAIL`                                                                                                                                                                                                             | Optional. Verified sender domain in Resend; see [`docs/email-smoke.md`](email-smoke.md).                                                                                                                                                                       |
| WhatsApp Reminders | `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TEMPLATE_NAME`, `WHATSAPP_TEMPLATE_LANGUAGE`                                                                                                                                         | Optional. Meta Graph API `v26.0` approved utility template and System User token; see [`docs/whatsapp-smoke.md`](whatsapp-smoke.md).                                                                                                                           |

---

## 3. Reverse Proxy, Raw Webhook Bodies & Shared Rate Limiting

1. **Client IP headers (`x-forwarded-for` / `x-real-ip`):**
   - Configure your ingress proxy / load balancer to overwrite or append the true client IP cleanly so clients cannot spoof `x-forwarded-for`.
   - `clientAddressFor()` reads the leftmost `x-forwarded-for` entry, falls back to `x-real-ip`, and falls back to `"shared"` only when neither header is present.
   - Counters live in PostgreSQL (`rate_limit_buckets`, migration `0017`), enforcing `20` requests / `10` minutes per IP for `"hold"` and `"order"`, and `60` requests / `10` minutes for authenticated `"owner"` actions across all web instances and deploys.
2. **Preserve raw bytes on webhook routes:**
   - Do **not** configure your reverse proxy, CDN, or WAF to reformat JSON bodies or throttle `/api/webhooks/razorpay` or `/api/webhooks/stripe`. Both handlers verify HMAC signatures over `await request.text()` raw bytes and are exempt from application rate limiting.

---

## 4. Payment Webhook Endpoint Registration

Register webhooks **before** enabling live services in `/dashboard/services`:

### Stripe (`POST https://<YOUR_HOST>/api/webhooks/stripe`)

- **API version:** `2026-03-25.dahlia` (pinned in `src/config/payments.ts`).
- **Events to subscribe:**
  - `checkout.session.completed`
  - `refund.created`
  - `refund.updated`
  - `refund.failed`
- Copy the endpoint signing secret (`whsec_<...>`) into `STRIPE_WEBHOOK_SECRET`.

### Razorpay (`POST https://<YOUR_HOST>/api/webhooks/razorpay`)

- **Port & TLS:** Public HTTPS on port `443` (Razorpay rejects localhost and non-standard ports).
- **Events to subscribe:**
  - `payment.captured`
  - `payment.failed`
  - `refund.processed`
  - `refund.failed`
- Copy the webhook secret into `RAZORPAY_WEBHOOK_SECRET`.

---

## 5. Production Topology (`web` + `jobs`), Docker & Structured Logging

### Option A — Containerized Production Deployment (Docker & Docker Compose, Recommended)

SlotSync ships a hardened 3-stage `Dockerfile` (`deps` -> `builder` -> `runner` on `node:20-bookworm-slim` with `output: "standalone"`, `tini` PID-1 signal forwarding, `ca-certificates`, and non-root `nextjs:nodejs` UID/GID `1001`) plus `compose.yaml`. One immutable image (`slotsync:production`) runs all three application roles (`migrate`, `web`, `jobs`) with zero `devDependencies` in the runtime layer:

1. **Configure `.env` (mode `0600`):**
   - Populate `.env` on the host from `.env.example` (never baked into image layers; `.dockerignore` excludes `.env*`).
   - Notice `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` is passed as a public Docker build argument by `compose.yaml` so Next.js inlines it into client bundles during `next build`; secret keys (`CLERK_SECRET_KEY`, `DATABASE_URL`, `STRIPE_SECRET_KEY`, `RAZORPAY_KEY_SECRET`, etc.) are injected strictly at container runtime.
2. **Start the full self-hosted stack (`db` + `migrate` + `web` + `jobs`):**
   ```bash
   POSTGRES_PASSWORD='<strong-db-password>' docker compose up -d --build --wait
   ```
   - `db` (`postgres:17-bookworm`) persists data in the `postgres_data` volume on the private `slotsync_internal` bridge network (port `5432` is not exposed publicly).
   - `migrate` (`node scripts/migrate.mjs`) waits for `db` health, applies all 22 Drizzle migrations (`0000`–`0021`) idempotently, verifies all 9 tables, logs `"event":"db.migrations.completed"`, and exits `0`.
   - `web` (`node server.js`, port `3000`) and `jobs` (`node scripts/run-jobs.mjs`) start only after `migrate` exits `0`, each supervised with container healthchecks (`GET /api/health` on `web`, database readiness check on `jobs`).
3. **Using an external managed PostgreSQL (RDS, Cloud SQL, Neon, Supabase):**
   Set `DOCKER_DATABASE_URL='postgresql://.../?sslmode=require'` (or pass `DATABASE_URL` directly to standalone `docker run` containers):
   ```bash
   docker build --build-arg NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY="$NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY" -t slotsync:production .
   docker run --rm --env-file .env slotsync:production node scripts/migrate.mjs
   docker run -d --name slotsync-web --restart unless-stopped -p 3000:3000 --env-file .env slotsync:production
   docker run -d --name slotsync-jobs --restart unless-stopped --stop-timeout 30 --env-file .env slotsync:production node scripts/run-jobs.mjs
   ```

### Option B — Bare-Metal / VM Two-Process Topology (`web` + `jobs`)

Build once from a clean lockfile install:

```bash
npm ci
npm run build
npm run db:migrate:prod
```

Run two logical processes against the same `DATABASE_URL` and environment:

1. **Web server (`web`, horizontally scalable to `N` instances):**
   ```bash
   npm run start
   ```
2. **Scheduled jobs (`jobs`, daemon or 1-minute cron):**
   - **Continuous worker (recommended):**
     ```bash
     npm run jobs
     ```
     Runs stale-hold expiry (`60s`), due email + WhatsApp reminders (`60s`), required-refund & stranded-webhook retries (`60s`), and stuck-`created` payment reconciliation (`300s`, 30-minute Checkout floor, never auto-confirms). Handles `SIGINT` / `SIGTERM` by draining active sweeps and closing the PostgreSQL pool.
   - **External cron alternative (every minute):**
     ```bash
     npm run jobs -- --once
     ```
   - **Multi-instance safety:** Running two `jobs` workers concurrently during a rolling deploy is safe (`pg_try_advisory_xact_lock(710401, 1)` + `FOR UPDATE SKIP LOCKED` + provider idempotency keys).

### Health Readiness Endpoint (`GET /api/health`)

- Exempt from Clerk middleware and application rate limiting, with `Cache-Control: no-store, max-age=0`.
- Returns `200 OK` (`{"status":"ok","database":"ready"}`) when PostgreSQL is reachable and all migrations/tables are present, or `503 Service Unavailable` (`{"status":"unhealthy","database":"not_ready"}`) without leaking internal hostnames or connection strings when unready.

### Structured JSON Log Monitoring (`src/lib/logger.ts`)

All operational logs are single-line JSON records automatically scrubbed of customer PII, raw bodies, signatures, client IPs, and tokens. Alert on:

- `"level":"error"` (`job.sweep.failed`, `job.runner.fatal`, `webhook.post_commit_refund_failed`, `db.migrations.failed`)
- `"event":"health.database.unready"` (container readiness probe returned `503`)
- `"event":"job.payment.attention_flagged"` (`payments.attention_flagged_at` stamped on an ended hold after 30 minutes — inspect in `/dashboard` and provider dashboard; never auto-confirmed)
- `"event":"job.webhook.stranded"` (`webhook_events` row retired with `refusal = 'unprocessed_stranded'`)

---

## 6. Post-Deploy Smoke Checks & Rollback

### Post-deploy verification

1. `GET /api/health` returns `200` (`{"status":"ok","database":"ready"}`).
2. `npm run jobs -- --once` (or `docker compose exec -T jobs node scripts/run-jobs.mjs --once`) exits `0` and prints four `"event":"job.sweep.completed"` JSON lines (`holds`, `reminders`, `webhooks_and_refunds`, `payment_reconciliation`).
3. `GET /` and `GET /book` return `200`.
4. Visiting `/dashboard` signed out redirects to `/sign-in`; signing in as `OWNER_EMAIL` opens `/dashboard`, while any other account renders `"Not the owner"`.
5. Configure studio name, timezone, slot interval, hold duration and payment region in `/dashboard/settings`, weekly hours in `/dashboard/availability`, and at least one active service in `/dashboard/services`, then verify slot rendering on `/book`.

### Rollback procedure

1. **Application rollback:** Redeploy the previous immutable build / container image for both `web` and `jobs`. Migrations `0015`–`0021` are additive (columns with defaults, partial indexes, and standalone `rate_limit_buckets`), so the prior release continues operating without destructive down-migrations.
2. **Database recovery:** Never drop or truncate `bookings`, `payments`, `webhook_events`, or `reminders` in production. If a bad deployment requires data restoration, pause `web` and `jobs`, restore PostgreSQL via PITR to a new recovery instance, reconcile any provider captures/refunds settled during the window via Stripe/Razorpay dashboards, switch `DATABASE_URL`, and resume `web` and `jobs`.
