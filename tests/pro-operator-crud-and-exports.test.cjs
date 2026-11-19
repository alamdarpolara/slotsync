"use strict";

const assert = require("node:assert/strict");
const { after, before, beforeEach, describe, it } = require("node:test");

// Load render-markup first so request-scope installs Next's AsyncLocalStorage baseline first.
const { renderedMarkup } = require("./support/render-markup.cjs");

require("./support/load-typescript.cjs").install();

const { NextRequest } = require("next/server");

const {
  addBooking,
  addService,
  availabilityActions,
  bookingActions,
  bookingsService,
  close,
  db,
  emptyEveryTable,
  resetRateLimits,
  schema,
  seedBusiness,
  serviceActions,
  signInAs,
} = require("./support/harness.cjs");
const React = require("react");

const {
  GET: getBookingsCsv,
} = require("@/app/dashboard/export/bookings/route");
const {
  GET: getCalendarIcs,
} = require("@/app/dashboard/export/calendar/route");
const { OwnerBookingsRoute } = require("@/components/dashboard/bookings-route");
const {
  OwnerBookingDetailRoute,
} = require("@/components/dashboard/booking-detail-route");
const { DASHBOARD_PATH, dashboardBookingDetailHref } = require("@/lib/links");

describe("Bug 2, Bug 5, Features 2, 3, 5, .ics, and Full Operator CRUD", () => {
  let mainService;

  before(async () => {
    await emptyEveryTable();
    await seedBusiness("Asia/Kolkata", 30);
    mainService = await addService({
      name: "Physiotherapy",
      durationMinutes: 60,
      bufferMinutes: 15,
      price: 100000,
      currency: "INR",
    });
  });

  beforeEach(async () => {
    await db.delete(schema.payments);
    await db.delete(schema.reminders);
    await db.delete(schema.bookings);
    await db.delete(schema.dateExceptions);
    await resetRateLimits();
    signInAs("owner");
  });

  after(async () => {
    await emptyEveryTable();
    await close();
  });

  it("Bug 2 — blocks cancelling or rescheduling past/already-started appointments without touching payment or refund state", async () => {
    const now = new Date("2027-08-15T10:00:00.000Z");
    const startedBooking = await addBooking({
      serviceId: mainService.id,
      startsAt: new Date("2027-08-15T09:30:00.000Z"), // started 30m ago
      endsAt: new Date("2027-08-15T10:30:00.000Z"),
      status: "confirmed",
    });
    await db.insert(schema.payments).values({
      bookingId: startedBooking.id,
      provider: "razorpay",
      providerOrderId: "order_started_1",
      providerPaymentId: "pay_started_1",
      amount: 100000,
      currency: "INR",
      status: "captured",
      refundRequired: false,
    });

    const cancelAttempt = await bookingsService.cancelConfirmedBooking(
      { bookingId: startedBooking.id },
      { now },
    );
    assert.equal(cancelAttempt.ok, false);
    assert.equal(cancelAttempt.issues[0].code, "appointment_already_started");

    const rescheduleAttempt = await bookingsService.rescheduleOwnerBooking(
      {
        bookingId: startedBooking.id,
        date: "2027-08-20",
        time: "11:00",
      },
      { now },
    );
    assert.equal(rescheduleAttempt.ok, false);
    assert.equal(
      rescheduleAttempt.issues[0].code,
      "appointment_already_started",
    );

    // Verify status and refundRequired were never mutated.
    const detail = await bookingsService.readOwnerBookingDetail(
      startedBooking.id,
      { now },
    );
    assert.equal(detail.state, "ready");
    assert.equal(detail.booking.status, "confirmed");
    assert.equal(detail.booking.hasStarted, true);
    assert.equal(detail.booking.canCancel, false);
    assert.equal(detail.booking.canReschedule, false);
    assert.equal(detail.booking.payment.refundRequired, false);

    // Detail SSR hides Cancel & Reschedule buttons and displays Started / Completed badge.
    const markup = await renderedMarkup({
      path: dashboardBookingDetailHref(startedBooking.id),
      render: () =>
        React.createElement(OwnerBookingDetailRoute, {
          params: Promise.resolve({ id: startedBooking.id }),
          readOptions: { now },
          onCancel: bookingActions.cancelBooking,
          onRetryRefund: bookingActions.retryBookingRefund,
          onReschedule: bookingActions.rescheduleBooking,
        }),
    });
    assert.ok(markup.includes('data-booking-started="true"'));
    assert.ok(!markup.includes("data-booking-cancel-form"));
    assert.ok(!markup.includes("Reschedule appointment"));
  });

  it("Bug 5 & Feature 2 — includes recent past bookings in [-14d, +14d] default window and aggregates single-SQL payment KPIs", async () => {
    const now = new Date("2027-08-20T06:00:00.000Z"); // 2027-08-20 11:30 IST

    const recentPast = await addBooking({
      serviceId: mainService.id,
      startsAt: new Date("2027-08-10T05:00:00.000Z"), // 10 days ago
      endsAt: new Date("2027-08-10T06:00:00.000Z"),
      status: "confirmed",
    });
    const cancelledRefundRetry = await addBooking({
      serviceId: mainService.id,
      startsAt: new Date("2027-08-22T05:00:00.000Z"),
      endsAt: new Date("2027-08-22T06:00:00.000Z"),
      status: "cancelled",
    });
    const stuckPending = await addBooking({
      serviceId: mainService.id,
      startsAt: new Date("2027-08-23T05:00:00.000Z"),
      endsAt: new Date("2027-08-23T06:00:00.000Z"),
      status: "pending",
      holdExpiresAt: new Date("2027-08-20T06:20:00.000Z"),
      customer: null,
    });

