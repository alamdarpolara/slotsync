"use strict";

const assert = require("node:assert/strict");
const { after, before, beforeEach, describe, it } = require("node:test");
const { eq, sql } = require("drizzle-orm");

require("./support/load-typescript.cjs").install();

// Required before harness so env memoisation sees synthetic Razorpay credentials for refund sweeps.
const { createRazorpayScript } = require("./support/razorpay-provider.cjs");

const {
  STUCK_CREATED_PAYMENT_AGE_MS,
  UNPROCESSED_WEBHOOK_AGE_MS,
} = require("@/config/jobs");
const {
  sweepStuckCreatedPayments,
  sweepWebhookRetries,
} = require("@/services/payments/reconciliation");
const {
  addBooking,
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");

const MINUTE_MS = 60_000;

describe("stuck-created payment reconciliation and webhook/refund retry sweeps", () => {
  let service;
  let seq = 0;

  before(async () => {
    await emptyEveryTable();
    await seedBusiness("Asia/Kolkata", 30);
    service = await addService({
      name: "Reconciliation Service",
      durationMinutes: 30,
      price: 70000,
      currency: "INR",
    });
  });

  beforeEach(async () => {
    await db.delete(schema.payments);
    await db.delete(schema.reminders);
    await db.delete(schema.webhookEvents);
    await db.delete(schema.bookings);
  });

  after(async () => {
    await emptyEveryTable();
    await close();
  });

  async function makeBooking({ status, holdExpiresAt }) {
    seq += 1;
    const startsAt = new Date(
      Date.UTC(2028, 4, 10, 6, 0, 0) + seq * 60 * MINUTE_MS,
    );
    const endsAt = new Date(startsAt.getTime() + 30 * MINUTE_MS);
    return addBooking({
      serviceId: service.id,
      startsAt,
      endsAt,
      status,
      ...(holdExpiresAt ? { holdExpiresAt } : {}),
      customer: {
        name: "Secret Customer Name",
        email: "secret.customer@example.com",
        phone: "+919876543210",
      },
    });
  }

  it("flags stuck created payments >=30m old on ended holds, honours the 30m Checkout floor, and NEVER confirms bookings", async () => {
    const now = new Date("2028-05-01T12:00:00.000Z");

    // 1. Expired hold + unpaid provider order >= 30m old -> hold_ended_order_unpaid.
    const expiredBooking = await makeBooking({ status: "expired" });
    const [unpaidOrder] = await db
      .insert(schema.payments)
      .values({
        bookingId: expiredBooking.id,
        provider: "razorpay",
