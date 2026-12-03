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

