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

