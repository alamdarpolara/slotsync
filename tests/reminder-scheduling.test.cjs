"use strict";

const assert = require("node:assert/strict");
const { after, before, beforeEach, describe, it } = require("node:test");
const { eq } = require("drizzle-orm");

require("./support/load-typescript.cjs").install();

const {
  REMINDER_LEAD_MINUTES,
  REMINDER_MIN_LEAD_MINUTES,
} = require("@/config/reminders");
const { computeReminderScheduledAt } = require("@/db/queries/reminders");
const { cancelConfirmedBooking } = require("@/services/bookings");
const {
  confirmPayment,
  reconcileRefundWebhook,
} = require("@/services/payments/confirmation");
const { createFakeProvider } = require("@/services/payments/fake");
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
const HOUR_MS = 60 * MINUTE_MS;

describe("confirmation reminder scheduling and cancellation cleanup", () => {
  let service;
  let seq = 0;

  before(async () => {
    await emptyEveryTable();
    await seedBusiness("Asia/Kolkata", 30);
    service = await addService({
      name: "Scheduled Reminder Cut",
      durationMinutes: 30,
      price: 80000,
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

  async function seedPendingWithOrder({ startsAt, status = "pending" }) {
    seq += 1;
    const endsAt = new Date(startsAt.getTime() + 30 * MINUTE_MS);
    const holdExpiresAt =
      status === "pending"
        ? new Date(startsAt.getTime() - 10 * MINUTE_MS)
        : undefined;

    const booking = await addBooking({
      serviceId: service.id,
      startsAt,
      endsAt,
      status,
      ...(holdExpiresAt ? { holdExpiresAt } : {}),
    });

    const orderId = `order_sched_${seq}`;
    const [payment] = await db
      .insert(schema.payments)
      .values({
        bookingId: booking.id,
        provider: "razorpay",
        providerOrderId: orderId,
        amount: service.price,
        currency: service.currency,
        status: "created",
      })
      .returning();

    return { booking, payment, orderId };
  }

