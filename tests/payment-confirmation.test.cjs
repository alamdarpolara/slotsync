"use strict";

// Confirmation is a transaction with a visible lock order: the idempotency row, the payment row,
// then the booking row. These cases check the committed ledger, not just the service's return value.

const assert = require("node:assert/strict");
const { after, beforeEach, describe, it } = require("node:test");
const { eq, sql } = require("drizzle-orm");

require("./support/load-typescript.cjs").install();
const {
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");
const { inFlight } = require("./support/in-flight.cjs");
const {
  confirmPayment,
  reconcileRefundWebhook,
} = require("@/services/payments/confirmation");

const NOW = new Date("2027-08-01T12:00:00.000Z");
const HOLD_UNTIL = new Date("2027-08-01T12:10:00.000Z");
const START = new Date("2027-08-10T09:00:00.000Z");
let service;
let serial = 0;

after(close);

beforeEach(async () => {
  await emptyEveryTable();
  await seedBusiness("Asia/Kolkata");
  service = await addService({
    name: "Confirmation fixture",
    durationMinutes: 60,
    price: 120000,
    currency: "INR",
  });
});

async function fixture({
  status = "pending",
  amount = 120000,
  currency = "INR",
  provider = "razorpay",
} = {}) {
  const index = serial++;
  const startsAt = new Date(START.getTime() + index * 3_600_000);
  const [booking] = await db
    .insert(schema.bookings)
    .values({
      serviceId: service.id,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 3_600_000),
      customerName: "Test Customer",
      customerEmail: "test@example.com",
      customerPhone: "+919876543210",
      status,
      holdExpiresAt: status === "pending" ? HOLD_UNTIL : null,
    })
    .returning();
  const [payment] = await db
    .insert(schema.payments)
    .values({
      bookingId: booking.id,
      provider,
      providerOrderId: `order_confirmation_${index}`,
      amount,
      currency,
      status: "created",
    })
    .returning();

  return { booking, payment };
}

function event(payment, overrides = {}) {
  return {
    provider: payment.provider,
    eventId: `event_${payment.id}`,
    eventType: "payment.captured",
    orderId: payment.providerOrderId,
    paymentId: `provider_payment_${payment.id}`,
    amount: payment.amount,
    currency: payment.currency,
    ...overrides,
  };
}

async function rows(table, id, column) {
  return db.select().from(table).where(eq(column, id));
}
