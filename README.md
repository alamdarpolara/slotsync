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

