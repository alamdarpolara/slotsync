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

