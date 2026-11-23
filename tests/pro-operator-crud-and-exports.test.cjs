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

    await db.insert(schema.payments).values([
      {
        bookingId: recentPast.id,
        provider: "razorpay",
        providerOrderId: "ord_kpi_1",
        providerPaymentId: "pay_kpi_1",
        amount: 100000,
        currency: "INR",
        status: "captured",
        refundRequired: false,
      },
      {
        bookingId: cancelledRefundRetry.id,
        provider: "razorpay",
        providerOrderId: "ord_kpi_2",
        providerPaymentId: "pay_kpi_2",
        amount: 100000,
        currency: "INR",
        status: "captured",
        refundRequired: true,
        providerRefundId: null,
      },
      {
        bookingId: stuckPending.id,
        provider: "razorpay",
        providerOrderId: "ord_kpi_stuck",
        amount: 100000,
        currency: "INR",
        status: "created",
        createdAt: new Date("2027-08-20T05:15:00.000Z"),
      },
    ]);

    const read = await bookingsService.readOwnerBookings({}, { now });
    assert.equal(read.state, "ready");
    assert.equal(read.filter.from, "2027-08-06");
    assert.equal(read.filter.to, "2027-09-03");
    assert.ok(read.items.some((item) => item.id === recentPast.id));

    assert.equal(read.paymentsOverview.capturedCount, 1);
    assert.equal(read.paymentsOverview.pendingRefundsCount, 1);
    assert.equal(read.paymentsOverview.refundsNeedingRetryCount, 1);
    assert.equal(read.paymentsOverview.stuckCreatedCount, 1);

    const listMarkup = await renderedMarkup({
      path: DASHBOARD_PATH,
      render: () =>
        React.createElement(OwnerBookingsRoute, {
          searchParams: Promise.resolve({}),
          readOptions: { now },
        }),
    });
    assert.ok(listMarkup.includes('data-payments-overview="true"'));
    assert.ok(!listMarkup.includes("customer@example.com"));
  });

  it("Feature 3 — projects per-channel reminder telemetry on booking detail and retries permanently failed reminders", async () => {
    const now = new Date("2027-08-18T06:00:00.000Z");
    const futureBooking = await addBooking({
      serviceId: mainService.id,
      startsAt: new Date("2027-08-25T06:00:00.000Z"),
      endsAt: new Date("2027-08-25T07:00:00.000Z"),
      status: "confirmed",
      customer: {
        name: "Devika Shah",
        email: "devika@example.com",
        phone: "+919876543210",
      },
    });

    const [failedEmail, sentWhatsapp] = await db
      .insert(schema.reminders)
      .values([
        {
          bookingId: futureBooking.id,
          type: "email",
          scheduledAt: new Date("2027-08-18T05:00:00.000Z"),
          failedAt: new Date("2027-08-18T05:05:00.000Z"),
          failureCode: "provider_rejected_422",
          attempts: 3,
        },
        {
          bookingId: futureBooking.id,
          type: "whatsapp",
          scheduledAt: new Date("2027-08-18T05:00:00.000Z"),
          sentAt: new Date("2027-08-18T05:01:00.000Z"),
          providerMessageId: "wamid.ok.123",
          attempts: 1,
        },
      ])
      .returning();

    const detailBefore = await bookingsService.readOwnerBookingDetail(
      futureBooking.id,
      { now },
    );
    assert.equal(detailBefore.state, "ready");
    assert.equal(detailBefore.booking.reminders.length, 2);

    const emailRem = detailBefore.booking.reminders.find(
      (item) => item.id === failedEmail.id,
    );
    const waRem = detailBefore.booking.reminders.find(
      (item) => item.id === sentWhatsapp.id,
    );
    assert.equal(emailRem.status, "failed");
    assert.equal(emailRem.canRetry, true);
    assert.equal(waRem.status, "sent");
    assert.equal(waRem.canRetry, false);

    // Retry failed email reminder with injected channel stub -> resets failedAt and marks sent!
    const retried = await bookingsService.retryReminderForBooking(
      { bookingId: futureBooking.id, reminderId: failedEmail.id },
      {
        now,
        channels: {
          email: {
            type: "email",
            sendReminder: async () => ({
              ok: true,
              delivery: {
                providerMessageId: "resend_retried_999",
              },
            }),
          },
        },
      },
    );
    assert.equal(retried.ok, true);
    assert.equal(retried.data.outcome, "sent");
    assert.equal(retried.data.providerMessageId, "resend_retried_999");

    const detailAfter = await bookingsService.readOwnerBookingDetail(
      futureBooking.id,
      { now },
    );
    const refreshedEmail = detailAfter.booking.reminders.find(
      (item) => item.id === failedEmail.id,
    );
    assert.equal(refreshedEmail.status, "sent");
    assert.equal(refreshedEmail.canRetry, false);
  });

  it("Feature 5 & .ics — exports PII-free formula-safe CSV and RFC 5545 .ics calendars behind requireOwner()", async () => {
    const formulaBooking = await addBooking({
      serviceId: mainService.id,
      startsAt: new Date("2026-11-29T05:00:00.000Z"),
      endsAt: new Date("2026-11-29T06:00:00.000Z"),
      status: "confirmed",
      customer: {
        name: '=HYPERLINK("https://evil.example")',
        email: "private-pii@example.com",
        phone: "+919999888877",
      },
    });

    // Stranger receives 403 on both route handlers.
    signInAs("stranger");
    const deniedCsv = await getBookingsCsv(
      new NextRequest("http://localhost/dashboard/export/bookings"),
    );
    assert.equal(deniedCsv.status, 403);
    const deniedIcs = await getCalendarIcs(
      new NextRequest("http://localhost/dashboard/export/calendar"),
    );
    assert.equal(deniedIcs.status, 403);

    signInAs("owner");
    const csvRes = await getBookingsCsv(
      new NextRequest(
        "http://localhost/dashboard/export/bookings?from=2026-11-28&to=2026-12-01",
      ),
    );
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers.get("content-type"), /text\/csv/);
    const csvText = await csvRes.text();
    assert.ok(
      csvText.startsWith(
        "booking_id,service,date,start_end_local,status,customer_name,amount,payment_provider,payment_status,refund_status\r\n",
      ),
    );
    // Formula injection neutralized with leading apostrophe + CSV quote escaping.
    assert.ok(csvText.includes("\"'=HYPERLINK("));
    // Zero customer email or phone in CSV!
    assert.ok(!csvText.includes("private-pii@example.com"));
    assert.ok(!csvText.includes("+919999888877"));

    // Range .ics export & single-booking .ics export.
    const icsRangeRes = await getCalendarIcs(
      new NextRequest(
        "http://localhost/dashboard/export/calendar?from=2026-11-28&to=2026-12-01",
      ),
    );
    assert.equal(icsRangeRes.status, 200);
    assert.match(icsRangeRes.headers.get("content-type"), /text\/calendar/);
    const icsRangeText = await icsRangeRes.text();
    assert.ok(icsRangeText.includes("BEGIN:VCALENDAR\r\n"));
    assert.ok(icsRangeText.includes("BEGIN:VEVENT\r\n"));
    assert.ok(!icsRangeText.includes("private-pii@example.com"));
    assert.ok(!icsRangeText.includes("+919999888877"));

    const icsSingleRes = await getCalendarIcs(
      new NextRequest(
        `http://localhost/dashboard/export/calendar?bookingId=${formulaBooking.id}`,
      ),
    );
    assert.equal(icsSingleRes.status, 200);
    const icsSingleText = await icsSingleRes.text();
    assert.ok(
      icsSingleText.includes(`booking-${formulaBooking.id}@slotsync.local`),
    );
  });

  it("Full CRUD — manual booking creation, rescheduling, internal notes, expired hold cleanup, exception updates, and service deletion guard", async () => {
    // 1. Service delete guard: unused service deletes cleanly; booked service is rejected.
    const unusedService = await addService({
      name: "Temporary Trial",
      durationMinutes: 30,
      price: 25000,
      currency: "INR",
    });
    const deleteUnused = await serviceActions.deleteService({
      id: unusedService.id,
    });
    assert.equal(deleteUnused.status, "ok");
    assert.equal(deleteUnused.data.deletedId, unusedService.id);

    // 2. Manual walk-in booking creation + overlap protection + reminder scheduling.
    const manualCreated = await bookingActions.createManualBooking({
      serviceId: mainService.id,
      date: "2028-05-15",
      time: "10:00",
      customerName: "Kiran Patel",
      customerEmail: "kiran@example.com",
      customerPhone: "+919812345678",
      internalNotes: "Walk-in cash deposit verified",
    });
    assert.equal(manualCreated.status, "ok");

    // Overlapping manual booking on the same window (including 15m buffer: 10:00..11:15) is refused.
    const clashingManual = await bookingActions.createManualBooking({
      serviceId: mainService.id,
      date: "2028-05-15",
      time: "11:00",
      customerName: "Second Caller",
      customerEmail: "second@example.com",
      customerPhone: "+919812345679",
    });
    assert.equal(clashingManual.status, "invalid");
    assert.equal(clashingManual.issues[0].code, "slot_conflict");

    // mainService now has 1 booking -> deleteService refuses with service_has_bookings!
    const deleteBooked = await serviceActions.deleteService({
      id: mainService.id,
    });
    assert.equal(deleteBooked.status, "invalid");
    assert.equal(deleteBooked.issues[0].code, "service_has_bookings");

    // 3. Reschedule confirmed booking + update internal notes.
    const rescheduled = await bookingActions.rescheduleBooking({
      bookingId: manualCreated.data.bookingId,
      date: "2028-05-16",
      time: "14:30",
    });
    assert.equal(rescheduled.status, "ok");

    const notesUpdated = await bookingActions.saveBookingNotes({
      bookingId: manualCreated.data.bookingId,
      internalNotes: "Moved to Tuesday afternoon per phone call",
    });
    assert.equal(notesUpdated.status, "ok");
    assert.equal(
      notesUpdated.data.internalNotes,
      "Moved to Tuesday afternoon per phone call",
    );

    const detail = await bookingsService.readOwnerBookingDetail(
      manualCreated.data.bookingId,
    );
    assert.equal(detail.state, "ready");
    assert.equal(detail.booking.localDate, "2028-05-16");
    assert.equal(detail.booking.localStartTime, "14:30");
    assert.equal(
      detail.booking.internalNotes,
      "Moved to Tuesday afternoon per phone call",
    );
    assert.equal(detail.booking.reminders.length, 2); // email + whatsapp channels

    // 4. Delete & purge unpaid expired holds while protecting confirmed records.
    const confirmedDeleteAttempt = await bookingActions.deleteTerminalBooking({
      bookingId: manualCreated.data.bookingId,
    });
    assert.equal(confirmedDeleteAttempt.status, "invalid");
    assert.equal(
      confirmedDeleteAttempt.issues[0].code,
      "booking_not_deletable",
    );

    const expiredOne = await addBooking({
      serviceId: mainService.id,
      startsAt: new Date("2028-05-17T05:00:00.000Z"),
      endsAt: new Date("2028-05-17T06:00:00.000Z"),
      status: "expired",
      customer: null,
    });
    const expiredTwo = await addBooking({
      serviceId: mainService.id,
      startsAt: new Date("2028-05-18T05:00:00.000Z"),
      endsAt: new Date("2028-05-18T06:00:00.000Z"),
      status: "expired",
      customer: null,
    });

    const singleDelete = await bookingActions.deleteTerminalBooking({
      bookingId: expiredOne.id,
    });
    assert.equal(singleDelete.status, "ok");
    assert.equal(singleDelete.data.deletedId, expiredOne.id);

    const purged = await bookingActions.purgeExpiredBookings();
    assert.equal(purged.status, "ok");
    assert.equal(purged.data.purgedCount, 1);
    const goneCheck = await bookingsService.readOwnerBookingDetail(
      expiredTwo.id,
    );
    assert.equal(goneCheck.state, "not_found");

    // 5. Availability exception update (custom hours -> updated split hours -> full-day closure).
    const addedException = await availabilityActions.addExceptionBlock({
      date: "2028-06-10",
      startsAt: "09:00",
      endsAt: "13:00",
    });
    assert.equal(addedException.status, "ok");

    const editedException = await availabilityActions.updateExceptionBlock({
      id: addedException.data.block.id,
      date: "2028-06-10",
      startsAt: "10:00",
      endsAt: "15:00",
    });
    assert.equal(editedException.status, "ok");

    const closedException = await availabilityActions.updateExceptionBlock({
      id: addedException.data.block.id,
      date: "2028-06-10",
    });
    assert.equal(closedException.status, "ok");
    assert.equal(closedException.data.block.startsAt, null);
  });
});
