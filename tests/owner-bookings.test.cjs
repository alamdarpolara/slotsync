"use strict";

// Bounded owner bookings list and single-booking detail reads:
//   - business-timezone date-range defaults (today..+14d inclusive) and DST boundaries;
//   - newest-first ordering (starts_at DESC, id DESC), page size 50, and total match count;
//   - status filter, lazy hold expiry before read, and GET empty-string normalization;
//   - strict PII boundary (customerName only on list rows; full customer details on detail only;
//     unknown/PII URL parameters rejected; zero PII logged).

const assert = require("node:assert/strict");
const { after, beforeEach, describe, it } = require("node:test");

const {
  addBooking,
  addService,
  bookingsService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
  validation,
} = require("./support/harness.cjs");
const {
  OWNER_BOOKINGS_DEFAULT_RANGE_DAYS,
  OWNER_BOOKINGS_PAGE_SIZE,
} = require("@/config/booking");
const { listOwnerBookingsPage } = require("@/db/queries/bookings");

const ABSENT_ID = "00000000-0000-4000-8000-000000000000";

beforeEach(async () => {
  await emptyEveryTable();
});

after(async () => {
  await emptyEveryTable();
  await close();
});

describe("owner bookings query validation", () => {
  it("normalizes empty GET form strings to defaults and parses valid filters", () => {
    const emptyForm = validation.readOwnerBookingsQuery({
      from: "",
      to: "",
      status: "",
      page: "",
    });

    assert.deepEqual(emptyForm, {
      status: "usable",
      query: {
        from: undefined,
        to: undefined,
        status: undefined,
        page: 1,
      },
    });

    const explicit = validation.readOwnerBookingsQuery({
      from: "2026-11-28",
      to: "2026-12-12",
      status: "confirmed",
      page: "2",
    });

    assert.deepEqual(explicit, {
      status: "usable",
      query: {
        from: "2026-11-28",
        to: "2026-12-12",
        status: "confirmed",
        page: 2,
      },
    });
  });

  it("refuses reversed ranges, impossible dates, bad pages, duplicate arrays, and PII query keys", () => {
    for (const bad of [
      { from: "2026-12-15", to: "2026-12-01" },
      { from: "2027-02-29" },
      { status: "archived" },
      { page: "0" },
      { page: "-1" },
      { status: ["confirmed", "pending"] },
      { email: "alice@example.com" },
      { customer: "Alice Sharma" },
      { phone: "+919876543210" },
    ]) {
      const parsed = validation.readOwnerBookingsQuery(bad);

      assert.equal(parsed.status, "invalid", JSON.stringify(bad));
    }
  });
});

describe("readOwnerBookings bounded list, timezone window, and PII boundary", () => {
  it("defaults to [-14, +14] local days around today in the business timezone and orders newest first", async () => {
    await seedBusiness("Asia/Kolkata", 30);
    const service = await addService({
      name: "Haircut",
      durationMinutes: 30,
      price: 50000,
      currency: "INR",
    });
    const secondService = await addService({
      name: "Shave",
      durationMinutes: 30,
      price: 30000,
      currency: "INR",
    });

    // 2026-11-27T20:00:00Z is already 2026-11-28 01:30 in Asia/Kolkata (+05:30).
    // Default window is 2026-11-14 .. 2026-12-12 inclusive.
    const now = new Date("2026-11-27T20:00:00.000Z");

    // 2026-11-13 23:59 IST -> excluded before local 2026-11-14 00:00 (2026-11-13T18:30:00Z).
    await addBooking({
      serviceId: service.id,
      startsAt: new Date("2026-11-13T18:00:00.000Z"),
      endsAt: new Date("2026-11-13T18:30:00.000Z"),
    });

    // 2026-11-28 00:00 IST -> inside window.
    const dayZero = await addBooking({
      serviceId: service.id,
      startsAt: new Date("2026-11-27T18:30:00.000Z"),
      endsAt: new Date("2026-11-27T19:00:00.000Z"),
      customer: {
        name: "Asha Rao",
        email: "asha@example.com",
        phone: "+919811112222",
      },
    });

    // Cancelled + re-booked slot at the exact same instant -> deterministic id DESC tie-break.
    const tieInstant = new Date("2026-12-05T06:00:00.000Z");
    const tieOne = await addBooking({
      serviceId: service.id,
      startsAt: tieInstant,
      endsAt: new Date("2026-12-05T06:30:00.000Z"),
      status: "cancelled",
    });
    const tieTwo = await addBooking({
      serviceId: secondService.id,
      startsAt: tieInstant,
      endsAt: new Date("2026-12-05T06:30:00.000Z"),
      status: "confirmed",
    });

    // 2026-12-12 23:30 IST -> inclusive end of +14d window (2026-12-12T18:00:00Z).
    const dayFourteen = await addBooking({
      serviceId: service.id,
      startsAt: new Date("2026-12-12T18:00:00.000Z"),
      endsAt: new Date("2026-12-12T18:30:00.000Z"),
    });

    // 2026-12-13 00:00 IST (2026-12-12T18:30:00Z) -> excluded right at +15d midnight.
    await addBooking({
      serviceId: service.id,
      startsAt: new Date("2026-12-12T18:30:00.000Z"),
      endsAt: new Date("2026-12-12T19:00:00.000Z"),
    });

    const read = await bookingsService.readOwnerBookings({}, { now });

    assert.equal(OWNER_BOOKINGS_DEFAULT_RANGE_DAYS, 14);
    assert.equal(OWNER_BOOKINGS_PAGE_SIZE, 50);
    assert.equal(read.state, "ready");
    assert.equal(read.filter.from, "2026-11-14");
    assert.equal(read.filter.to, "2026-12-12");
    assert.equal(read.filter.pageSize, 50);
    assert.equal(read.totalCount, 4);
    assert.equal(read.totalPages, 1);

    const expectedTieOrder =
      tieOne.id > tieTwo.id ? [tieOne.id, tieTwo.id] : [tieTwo.id, tieOne.id];

    assert.deepEqual(
      read.items.map((item) => item.id),
      [dayFourteen.id, ...expectedTieOrder, dayZero.id],
    );

    const ashaRow = read.items.find((item) => item.id === dayZero.id);

    assert.equal(ashaRow.localDate, "2026-11-28");
    assert.equal(ashaRow.localStartTime, "00:00");
    assert.equal(ashaRow.customerName, "Asha Rao");
    assert.equal("customerEmail" in ashaRow, false);
    assert.equal("customerPhone" in ashaRow, false);
    assert.equal("holdToken" in ashaRow, false);

    // Verify the SQL query projection itself omits email, phone, and holdToken.
    const rawRows = await listOwnerBookingsPage({
      startsAtFrom: new Date("2026-11-27T18:30:00.000Z"),
      startsAtBefore: new Date("2026-12-12T18:30:00.000Z"),
      limit: 10,
      offset: 0,
    });

    assert.equal("customerEmail" in rawRows[0], false);
    assert.equal("customerPhone" in rawRows[0], false);
    assert.equal("holdToken" in rawRows[0], false);
  });

  it("caps each page at fifty rows while reporting the full matched total", async () => {
    await seedBusiness("Asia/Kolkata", 30);
    const service = await addService({
      name: "Consult",
      durationMinutes: 30,
      price: 40000,
      currency: "INR",
    });

    const baseMs = Date.parse("2026-12-01T04:00:00.000Z");

    for (let index = 0; index < 65; index += 1) {
      const startsAt = new Date(baseMs + index * 3_600_000);
      const endsAt = new Date(startsAt.getTime() + 1_800_000);

      await addBooking({ serviceId: service.id, startsAt, endsAt });
    }

    const now = new Date("2026-11-28T10:00:00.000Z");
    const pageOne = await bookingsService.readOwnerBookings(
      { from: "2026-11-28", to: "2026-12-12", page: "1" },
      { now },
    );
    const pageTwo = await bookingsService.readOwnerBookings(
      { from: "2026-11-28", to: "2026-12-12", page: "2" },
      { now },
    );

    assert.equal(pageOne.state, "ready");
    assert.equal(pageOne.totalCount, 65);
    assert.equal(pageOne.totalPages, 2);
    assert.equal(pageOne.items.length, 50);

    assert.equal(pageTwo.state, "ready");
    assert.equal(pageTwo.totalCount, 65);
    assert.equal(pageTwo.items.length, 15);

    const combinedIds = new Set([
      ...pageOne.items.map((item) => item.id),
      ...pageTwo.items.map((item) => item.id),
    ]);

    assert.equal(combinedIds.size, 65);
  });

  it("sweeps stale holds before filtering by status and spans a DST fall-back day accurately", async () => {
    await seedBusiness("America/New_York", 30);
    const service = await addService({
      name: "Session",
      durationMinutes: 30,
      price: 8000,
      currency: "USD",
    });

    const now = new Date("2026-11-01T12:00:00.000Z");

    // Lapsed pending hold on 2026-11-01 (DST fall-back day in New York: 04:00Z..05:00Z+1d = 25h).
    const lapsedHold = await addBooking({
      serviceId: service.id,
      startsAt: new Date("2026-11-01T15:00:00.000Z"),
      endsAt: new Date("2026-11-01T15:30:00.000Z"),
      status: "pending",
      holdExpiresAt: new Date("2026-11-01T11:59:00.000Z"),
      customer: null,
    });
    // Late evening 2026-11-01 23:30 EST = 2026-11-02T04:30:00Z (hour 24.5 of the 25-hour local day!).
    const lateDstDay = await addBooking({
      serviceId: service.id,
      startsAt: new Date("2026-11-02T04:30:00.000Z"),
      endsAt: new Date("2026-11-02T05:00:00.000Z"),
      status: "confirmed",
    });

    const expiredOnly = await bookingsService.readOwnerBookings(
      { from: "2026-11-01", to: "2026-11-01", status: "expired" },
      { now },
    );
    const confirmedOnly = await bookingsService.readOwnerBookings(
      { from: "2026-11-01", to: "2026-11-01", status: "confirmed" },
      { now },
    );

    assert.equal(expiredOnly.state, "ready");
    assert.deepEqual(
      expiredOnly.items.map((item) => item.id),
      [lapsedHold.id],
    );
    assert.equal(confirmedOnly.state, "ready");
    assert.deepEqual(
      confirmedOnly.items.map((item) => item.id),
      [lateDstDay.id],
    );
    assert.equal(confirmedOnly.items[0].localDate, "2026-11-01");
    assert.equal(confirmedOnly.items[0].localStartTime, "23:30");
  });

  it("returns invalid_query without logging PII when a URL carries customer parameters", async () => {
    await seedBusiness("Asia/Kolkata", 30);

    const warnings = [];
    const originalWarn = console.warn;

    console.warn = (...parts) => warnings.push(parts.join(" "));

    try {
      const read = await bookingsService.readOwnerBookings(
        { email: "secret@example.com" },
        { now: new Date("2026-11-28T08:00:00.000Z") },
      );

      assert.equal(read.state, "invalid_query");
      assert.equal(read.defaults.from, "2026-11-14");
      assert.equal(read.defaults.to, "2026-12-12");
      assert.equal(warnings.length, 0);
    } finally {
      console.warn = originalWarn;
    }
  });
});

describe("readOwnerBookingDetail full owner view and live action eligibility", () => {
  it("returns full customer details, refund_required state, and live cancel / retry flags", async () => {
    await seedBusiness("Asia/Kolkata", 30);
    const service = await addService({
      name: "Deep Tissue",
      durationMinutes: 60,
      bufferMinutes: 15,
      price: 120000,
      currency: "INR",
    });

    const confirmed = await addBooking({
      serviceId: service.id,
      startsAt: new Date("2026-12-03T05:00:00.000Z"),
      endsAt: new Date("2026-12-03T06:00:00.000Z"),
      status: "confirmed",
      customer: {
        name: "Rohan Mehta",
        email: "rohan@example.com",
        phone: "+919822223333",
      },
    });
    const [payment] = await db
      .insert(schema.payments)
      .values({
        bookingId: confirmed.id,
        provider: "razorpay",
        providerOrderId: "order_owner_1",
        providerPaymentId: "pay_owner_1",
        amount: 120000,
        currency: "INR",
        status: "captured",
        refundRequired: false,
      })
      .returning();

    const activeDetail = await bookingsService.readOwnerBookingDetail(
      confirmed.id,
      { now: new Date("2026-11-28T08:00:00.000Z") },
    );

    assert.equal(activeDetail.state, "ready");
    assert.equal(activeDetail.booking.customerName, "Rohan Mehta");
    assert.equal(activeDetail.booking.customerEmail, "rohan@example.com");
    assert.equal(activeDetail.booking.customerPhone, "+919822223333");
    assert.equal("holdToken" in activeDetail.booking, false);
    assert.equal(activeDetail.booking.canCancel, true);
    assert.equal(activeDetail.booking.canRetryRefund, false);

    // Simulate a cancelled booking whose refund needs retry (refund_required = true, no provider_refund_id).
    await db
      .update(schema.bookings)
      .set({ status: "cancelled" })
      .where(require("drizzle-orm").eq(schema.bookings.id, confirmed.id));
    await db
      .update(schema.payments)
      .set({ refundRequired: true })
      .where(require("drizzle-orm").eq(schema.payments.id, payment.id));

    const needsRetry = await bookingsService.readOwnerBookingDetail(
      confirmed.id,
      { now: new Date("2026-11-28T08:05:00.000Z") },
    );

    assert.equal(needsRetry.state, "ready");
    assert.equal(needsRetry.booking.canCancel, false);
    assert.equal(needsRetry.booking.payment.refundRequired, true);
    assert.equal(needsRetry.booking.canRetryRefund, true);

    // Once provider_refund_id is recorded as pending at the provider, retry is suppressed to avoid a dead button.
    await db
      .update(schema.payments)
      .set({ providerRefundId: "rfnd_pending_1" })
      .where(require("drizzle-orm").eq(schema.payments.id, payment.id));

    const pendingAtProvider = await bookingsService.readOwnerBookingDetail(
      confirmed.id,
      { now: new Date("2026-11-28T08:06:00.000Z") },
    );

    assert.equal(pendingAtProvider.state, "ready");
    assert.equal(pendingAtProvider.booking.canRetryRefund, false);
  });

  it("answers not_found for malformed or absent booking IDs and not_configured without settings", async () => {
    await seedBusiness("Asia/Kolkata", 30);

    const badUuid = await bookingsService.readOwnerBookingDetail("not-a-uuid");
    const missing = await bookingsService.readOwnerBookingDetail(ABSENT_ID);

    assert.deepEqual(badUuid, { state: "not_found" });
    assert.deepEqual(missing, { state: "not_found" });

    await db.delete(schema.businessSettings);
    const unconfiguredList = await bookingsService.readOwnerBookings({});
    const unconfiguredDetail =
      await bookingsService.readOwnerBookingDetail(ABSENT_ID);

    assert.equal(unconfiguredList.state, "not_configured");
    assert.equal(unconfiguredDetail.state, "not_configured");
  });
});
