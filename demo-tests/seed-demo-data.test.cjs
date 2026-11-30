"use strict";

/**
 * Single-command Demo Data Importer & Full-Surface Verification Test
 *
 * Run with ONE command:
 *   npm run test:demo
 *
 * Imports comprehensive, date-relative dummy data covering every app state,
 * verifies SSR rendering across all public and system-admin routes, and leaves
 * all seeded records persisted in PostgreSQL for manual testing & README screenshots.
 */

const assert = require("node:assert/strict");
const Module = require("node:module");
const { after, before, describe, it } = require("node:test");

// Provide safe local fallbacks only if .env has not already set them, so SSR
// verification works out of the box on any developer machine.
process.env.OWNER_EMAIL ??= "owner@luminastudio.example";
process.env.RAZORPAY_KEY_ID ??= "rzp_test_DemoKeyId";
process.env.RAZORPAY_KEY_SECRET ??= "demo_razorpay_secret_not_real";
process.env.RAZORPAY_WEBHOOK_SECRET ??= "demo_razorpay_webhook_secret";

const { renderedMarkup } = require("../tests/support/render-markup.cjs");

require("../tests/support/load-typescript.cjs").install();

// Stub Clerk server session during offline SSR verification in demo-tests without
// importing tests/support/harness.cjs (which wipes tables on beforeEach).
const originalModuleLoad = Module._load;
const demoAuth = async () => ({ userId: "user_demo_owner" });
demoAuth.protect = async () => ({ userId: "user_demo_owner" });
Module._load = function stubClerkForDemo(request, parent, isMain) {
  if (request === "@clerk/nextjs/server") {
    return {
      auth: demoAuth,
      currentUser: async () => ({
        id: "user_demo_owner",
        emailAddresses: [
          {
            id: "email_demo_owner",
            emailAddress: process.env.OWNER_EMAIL,
          },
        ],
        primaryEmailAddressId: "email_demo_owner",
      }),
      clerkMiddleware: () => () => {},
    };
  }
  return originalModuleLoad.call(this, request, parent, isMain);
};

const React = require("react");
const { closeDb } = require("@/db");
const {
  bookHref,
  dashboardBookingDetailHref,
  holdHref,
  paymentReturnHref,
} = require("@/lib/links");
const { readBookingPage } = require("@/services/booking");
const { readBookingInsights } = require("@/services/booking-insights");
const { readOwnerBookings } = require("@/services/bookings");
const { readBookQuery } = require("@/validation/book");

const HomePage = require("@/app/page").default;
const BookPage = require("@/app/book/page").default;
const HoldPage = require("@/app/book/hold/[id]/page").default;
const ReturnPage = require("@/app/book/return/[id]/page").default;
const { OwnerBookingsRoute } = require("@/components/dashboard/bookings-route");
const {
  OwnerBookingDetailRoute,
} = require("@/components/dashboard/booking-detail-route");
const {
  OwnerAvailabilityRoute,
} = require("@/components/dashboard/availability-route");
const { OwnerServicesRoute } = require("@/components/dashboard/services-route");
const { OwnerSettingsRoute } = require("@/components/dashboard/settings-route");

const { seedComprehensiveDemoData } = require("./demo-fixtures.cjs");

const noopAction = async () => ({ status: "denied" });

describe("SlotSync single-command demo data import & full-app readiness", () => {
  let seeded = null;

  before(async () => {
    seeded = await seedComprehensiveDemoData();
  });

  after(async () => {
    if (seeded) {
      const summaryLines = [
        "",
        "========================================================================",
        "  SlotSync Demo Data Imported & Verified (Persisted in PostgreSQL)",
        "========================================================================",
        `  Studio         : Lumina Studio & Wellness (${seeded.studioTimezone})`,
        `  Today          : ${seeded.today}`,
        "",
        "  GitHub Calendar Status Cases (/book):",
        `    - Booked (Green)          : ${seeded.calendarDays.bookedDayA}, ${seeded.calendarDays.splitHoursBookedDay}`,
        `    - All Taken (Amber)       : ${seeded.calendarDays.fullyTakenDay}`,
        `    - Locked Hold (Amber)     : ${seeded.calendarDays.lockedHoldDay}`,
        `    - Cancelled (Neutral)     : ${seeded.calendarDays.cancelledOnlyDay}`,
        `    - Closed / No Period      : ${seeded.calendarDays.holidayClosedDay} + Sundays`,
        "",
        "  Ready-to-Screenshot Routes (start with `npm run dev`):",
        "    - Home page               : http://localhost:3000/",
        `    - Booking page            : http://localhost:3000${bookHref({ service: seeded.services.executive.id, date: seeded.calendarDays.bookedDayA })}`,
        `    - Live Hold page          : http://localhost:3000${holdHref(seeded.records.liveHoldBooking.id)}`,
        `    - Confirmed Return page   : http://localhost:3000${paymentReturnHref(seeded.records.todayConfirmedPrimary.id)}`,
        "    - System Admin (Bookings) : http://localhost:3000/dashboard",
        `    - Refund Retry Detail     : http://localhost:3000${dashboardBookingDetailHref(seeded.records.actionableRefundBooking.id)}`,
        `    - Reminder Retry Detail   : http://localhost:3000${dashboardBookingDetailHref(seeded.records.failedReminderBooking.id)}`,
        "    - Availability & Overrides: http://localhost:3000/dashboard/availability",
        "    - Services Catalogue      : http://localhost:3000/dashboard/services",
        "    - Settings (Req / Opt)    : http://localhost:3000/dashboard/settings",
        "========================================================================",
        "",
      ];
      process.stdout.write(summaryLines.join("\n"));
    }

    await closeDb();
  });

  it("populates all four GitHub-calendar status colors on /book (neutral no_period, green booked, neutral cancelled, amber taken_or_locked)", async () => {
    const page = await readBookingPage(
      readBookQuery({
        service: seeded.services.executive.id,
        date: seeded.calendarDays.bookedDayA,
      }),
    );
    assert.equal(page.state, "slots");

    const insights = await readBookingInsights({
      services: page.services,
      selectedServiceId: seeded.services.executive.id,
      date: seeded.calendarDays.bookedDayA,
      today: seeded.today,
    });
    assert.ok(insights, "expected booking insights to be populated");

    const byDate = new Map(insights.days30.map((day) => [day.date, day]));

    // 1. No booking period (closed holiday + Sundays) -> neutral (no green)
    const closedDay = byDate.get(seeded.calendarDays.holidayClosedDay);
    assert.ok(closedDay);
    assert.equal(closedDay.calendarStatus, "no_period");
    assert.equal(closedDay.dotTone, "neutral");

    // 2. Booked day -> green
    const bookedDay = byDate.get(seeded.calendarDays.bookedDayA);
    assert.ok(bookedDay);
    assert.equal(bookedDay.calendarStatus, "booked");
    assert.equal(bookedDay.dotTone, "booked");

    // 3. Cancelled-only day -> neutral (no green)
    const cancelledDay = byDate.get(seeded.calendarDays.cancelledOnlyDay);
    assert.ok(cancelledDay);
    assert.equal(cancelledDay.calendarStatus, "cancelled");
    assert.equal(cancelledDay.dotTone, "neutral");

    // 4. Already taken (100% full) AND currently locked (live pending hold) -> distinct "taken" color
    const fullDay = byDate.get(seeded.calendarDays.fullyTakenDay);
    assert.ok(fullDay);
    assert.equal(fullDay.calendarStatus, "taken_or_locked");
    assert.equal(fullDay.dotTone, "taken");

    const lockedDay = byDate.get(seeded.calendarDays.lockedHoldDay);
    assert.ok(lockedDay);
    assert.equal(lockedDay.calendarStatus, "taken_or_locked");
    assert.equal(lockedDay.dotTone, "taken");

    // Open unbooked day -> neutral (not green!)
    const openDay = byDate.get(seeded.calendarDays.openUnbookedDay);
    assert.ok(openDay);
    assert.equal(openDay.calendarStatus, "open");
    assert.equal(openDay.dotTone, "neutral");
  });

  it("renders public Home (/), Booking (/book), Live Hold (/book/hold/[id]), and Confirmed Return (/book/return/[id]) cleanly", async () => {
    const homeMarkup = await renderedMarkup({
      path: "/",
      render: () => React.createElement(HomePage),
    });
    assert.ok(homeMarkup.includes("Interactive flow preview"));

    const bookMarkup = await renderedMarkup({
      path: bookHref({
        service: seeded.services.executive.id,
        date: seeded.calendarDays.bookedDayA,
      }),
      render: () =>
        React.createElement(BookPage, {
          searchParams: Promise.resolve({
            service: seeded.services.executive.id,
            date: seeded.calendarDays.bookedDayA,
          }),
        }),
    });
    assert.ok(bookMarkup.includes('data-github-availability-calendar="true"'));
    assert.ok(bookMarkup.includes("gh-status-booked"));
    assert.ok(bookMarkup.includes("gh-status-taken"));
    assert.ok(bookMarkup.includes("gh-status-neutral"));
    assert.ok(!bookMarkup.includes('style="'));

    const holdMarkup = await renderedMarkup({
      path: holdHref(seeded.records.liveHoldBooking.id),
      render: () =>
        React.createElement(HoldPage, {
          params: Promise.resolve({ id: seeded.records.liveHoldBooking.id }),
          searchParams: Promise.resolve({}),
        }),
    });
    assert.ok(holdMarkup.includes("Executive Recovery Session"));

    const returnMarkup = await renderedMarkup({
      path: paymentReturnHref(seeded.records.todayConfirmedPrimary.id),
      render: () =>
        React.createElement(ReturnPage, {
          params: Promise.resolve({
            id: seeded.records.todayConfirmedPrimary.id,
          }),
        }),
    });
    assert.ok(returnMarkup.includes("Payment confirmed"));
  });

  it("populates all KPIs, charts, edge cases, services, availability exceptions, and Required/Optional settings in System Admin", async () => {
    const ownerEmail = process.env.OWNER_EMAIL;
    const ownerAuth = {
      signedInAs: { userId: "user_demo_owner", email: ownerEmail },
    };

    const ownerRead = await readOwnerBookings({});
    assert.equal(ownerRead.state, "ready");
    assert.ok(ownerRead.paymentsOverview.capturedCount >= 18);
    assert.equal(ownerRead.paymentsOverview.pendingRefundsCount, 2);
    assert.equal(ownerRead.paymentsOverview.refundsNeedingRetryCount, 1);
    assert.equal(ownerRead.paymentsOverview.stuckCreatedCount, 1);

    const bookingsMarkup = await renderedMarkup({
      ...ownerAuth,
      path: "/dashboard",
      render: () =>
        React.createElement(OwnerBookingsRoute, {
          searchParams: Promise.resolve({}),
          onCreateManualBooking: noopAction,
          onPurgeExpiredBookings: noopAction,
        }),
    });
    assert.ok(bookingsMarkup.includes('data-today-agenda="true"'));
    assert.ok(bookingsMarkup.includes('data-analytics-charts="true"'));
    assert.ok(bookingsMarkup.includes('data-peak-heatmap="true"'));
    assert.ok(bookingsMarkup.includes("Refund required"));

    const refundDetailMarkup = await renderedMarkup({
      ...ownerAuth,
      path: dashboardBookingDetailHref(
        seeded.records.actionableRefundBooking.id,
      ),
      render: () =>
        React.createElement(OwnerBookingDetailRoute, {
          params: Promise.resolve({
            id: seeded.records.actionableRefundBooking.id,
          }),
          onCancel: noopAction,
          onRetryRefund: noopAction,
          onRetryReminder: noopAction,
          onReschedule: noopAction,
          onSaveNotes: noopAction,
          onDeleteExpired: noopAction,
        }),
    });
    assert.ok(refundDetailMarkup.includes("data-booking-retry-refund-form"));

    const reminderDetailMarkup = await renderedMarkup({
      ...ownerAuth,
      path: dashboardBookingDetailHref(seeded.records.failedReminderBooking.id),
      render: () =>
        React.createElement(OwnerBookingDetailRoute, {
          params: Promise.resolve({
            id: seeded.records.failedReminderBooking.id,
          }),
          onCancel: noopAction,
          onRetryRefund: noopAction,
          onRetryReminder: noopAction,
          onReschedule: noopAction,
          onSaveNotes: noopAction,
          onDeleteExpired: noopAction,
        }),
    });
    assert.ok(reminderDetailMarkup.includes('data-reminder-status="failed"'));

    const availabilityMarkup = await renderedMarkup({
      ...ownerAuth,
      path: "/dashboard/availability",
      render: () =>
        React.createElement(OwnerAvailabilityRoute, {
          onUpdateWeeklyHours: noopAction,
          onAddExceptionBlock: noopAction,
          onUpdateExceptionBlock: noopAction,
          onRemoveExceptionBlock: noopAction,
        }),
    });
    assert.ok(availabilityMarkup.includes("Studio closed all day"));

    const servicesMarkup = await renderedMarkup({
      ...ownerAuth,
      path: "/dashboard/services",
      render: () =>
        React.createElement(OwnerServicesRoute, {
          onCreateService: noopAction,
          onUpdateService: noopAction,
          onToggleServiceActive: noopAction,
          onDeleteService: noopAction,
        }),
    });
    assert.ok(servicesMarkup.includes("Retired"));
    assert.ok(servicesMarkup.includes("data-delete-service-form"));

    const settingsMarkup = await renderedMarkup({
      ...ownerAuth,
      path: "/dashboard/settings",
      render: () =>
        React.createElement(OwnerSettingsRoute, {
          onUpdateSettings: noopAction,
          onRunMaintenanceSweeps: noopAction,
        }),
    });
    assert.ok(settingsMarkup.includes('data-settings-required="true"'));
    assert.ok(settingsMarkup.includes('data-settings-optional="true"'));
    assert.ok(settingsMarkup.includes("Required settings"));
    assert.ok(settingsMarkup.includes("Optional settings"));
  });
});
