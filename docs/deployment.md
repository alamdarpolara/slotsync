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

