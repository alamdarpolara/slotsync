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
