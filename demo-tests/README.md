# SlotSync Demo Data Suite (`demo-tests/`)

Imports realistic, date-relative dummy data across every table and edge case in a **single command**, verifies every public and system-admin screen via `node:test`, and keeps all records persisted in PostgreSQL so you can immediately launch `npm run dev` and capture `README` screenshots.

## Single Command

```bash
npm run test:demo
```

_(Alias: `npm run demo`)_

> **Note:** Running `npm test` executes the hermetic acceptance suite (`tests/*.test.cjs`), which truncates tables between tests. Run `npm run test:demo` whenever you want your local database populated with screenshot-ready demo data.

## Seeded Scenarios Covered

1. **Settings (`/dashboard/settings`)**:
   - **Required settings** (`Lumina Studio & Wellness`, `Asia/Kolkata`, `India` / `INR`, `30m` grid, `15m` hold) + **Optional settings** (tagline, studio location, contact info, announcement banner, cancellation policy, 12h clock, status calendar, visitor timezone switcher, Email + WhatsApp reminders).
2. **Services (`/dashboard/services`)**:
   - 4 active bookable services (`30m`, `60m`, `60m + 15m buffer`, `90m + 15m buffer`),
   - 1 **Retired** historical service (linked to past ledger rows, hidden on `/book`),
   - 1 **Unused** service (`0 bookings`, displays permanent `Delete`).
3. **Availability & Date Exceptions (`/dashboard/availability`)**:
   - Weekly hours (Mon–Fri full days, Wednesday evening hours until `20:00`, Saturday half-day, Sunday closed),
   - Upcoming **split-shift** exception (`09:00–12:00` & `14:00–18:00`), **full-day holiday closure** (`Studio closed all day`), and **corporate full-day block**.
4. **GitHub-Style Status Calendar (`/book`)**:
   - **No booking period** (Sundays + holiday closure): **Neutral**
   - **Booked** (days with confirmed sessions and remaining capacity): **Green**
   - **Cancelled** (day where bookings were cancelled and 0 active bookings remain): **Neutral**
   - **Already taken or currently locked** (100% fully booked day + day with an active 2-hour `pending` hold): **Distinct Amber**
5. **Bookings, Analytics, Refunds & Reminders (`/dashboard` & `/dashboard/bookings/[id]`)**:
   - 12-day historical revenue & volume curve, conversion funnel, service demand mix, and peak-hour heatmap,
   - Today's confirmed appointments (`Today's agenda`),
   - Live pending checkout hold (`/book/hold/[id]`),
   - Cancelled booking with **settled refund** (`rfnd_demo_settled_9001`),
   - Cancelled booking with **pending provider settlement** (`Pending refunds: 1`),
   - Cancelled booking with **failed refund needing retry** (`Refunds needing retry: 1` + `Retry refund` action),
   - Confirmed booking with **failed WhatsApp reminder** (`Retry` reminder action),
   - Expired hold with **stuck checkout order >30m** (`Stuck orders: 1`) + unpaid expired hold (`Purge unpaid expired holds`),
   - Webhook audit events (`confirmed`, `refused`, `ignored`) and private operator notes.
