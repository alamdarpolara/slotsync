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

