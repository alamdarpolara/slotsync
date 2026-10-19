"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { join } = require("node:path");
const { after, before, beforeEach, describe, it } = require("node:test");
const { eq, sql } = require("drizzle-orm");

require("./support/load-typescript.cjs").install();

// Required before harness so env memoisation sees synthetic Razorpay credentials.
const { createRazorpayScript } = require("./support/razorpay-provider.cjs");

const {
  HOLD_SWEEP_ADVISORY_LOCK_KEY,
  HOLD_SWEEP_ADVISORY_LOCK_NAMESPACE,
  STUCK_CREATED_PAYMENT_AGE_MS,
  UNPROCESSED_WEBHOOK_AGE_MS,
} = require("@/config/jobs");
const { runScheduledSweeps, startScheduler } = require("@/services/jobs");
const { confirmPayment } = require("@/services/payments/confirmation");
const {
  createFakeEmailProvider,
  createFakeWhatsAppProvider,
} = require("@/services/reminders/fake");
const {
  addBooking,
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");

const ROOT = join(__dirname, "..");
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

describe("unified scheduled jobs runner and multi-instance concurrency", () => {
  let service;
  let seq = 0;

  before(async () => {
    await emptyEveryTable();
    await seedBusiness("Asia/Kolkata", 30);
    service = await addService({
      name: "Scheduler Suite Service",
      durationMinutes: 30,
      price: 75000,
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

  async function nextSlotBooking({ status, startsAt, holdExpiresAt }) {
    seq += 1;
    const start =
      startsAt ??
      new Date(Date.UTC(2028, 6, 10, 6, 0, 0) + seq * 60 * MINUTE_MS);
    const endsAt = new Date(start.getTime() + 30 * MINUTE_MS);
    return addBooking({
      serviceId: service.id,
      startsAt: start,
      endsAt,
      status,
      ...(holdExpiresAt ? { holdExpiresAt } : {}),
      customer: {
        name: "Confidential Name",
        email: "confidential.pii@example.com",
        phone: "+919876543210",
      },
    });
  }

  it("executes all four sweeps in one pass, emits PII-free structured logs, and is a 0-write no-op on immediate repeat", async () => {
    const now = new Date("2028-06-10T12:00:00.000Z");

    // 1. Stale hold due for expiry.
    const staleHold = await nextSlotBooking({
      status: "pending",
      holdExpiresAt: new Date(now.getTime() - 5 * MINUTE_MS),
    });

    // 2. Confirmed booking whose email + whatsapp reminders are due at `now`.
    const confirmedBooking = await nextSlotBooking({
      status: "pending",
      startsAt: new Date(now.getTime() + 20 * HOUR_MS),
      holdExpiresAt: new Date(now.getTime() - 2 * HOUR_MS),
    });
    seq += 1;
    const orderId = `order_sched_full_${seq}`;
    await db.insert(schema.payments).values({
      bookingId: confirmedBooking.id,
      provider: "razorpay",
      providerOrderId: orderId,
      amount: service.price,
      currency: service.currency,
      status: "created",
    });
    await confirmPayment(
      {
        provider: "razorpay",
        eventId: `evt_sched_full_${seq}`,
        eventType: "payment.captured",
        orderId,
        paymentId: `pay_sched_full_${seq}`,
        amount: service.price,
        currency: service.currency,
      },
      { now: new Date(now.getTime() - 25 * HOUR_MS) },
    );
    // Move scheduled_at to `now - 1m` so both channels are due at `now`.
    await db
      .update(schema.reminders)
