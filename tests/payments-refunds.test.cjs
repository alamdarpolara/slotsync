"use strict";

const assert = require("node:assert/strict");
const { after, before, describe, it } = require("node:test");
const { eq, sql } = require("drizzle-orm");

require("./support/load-typescript.cjs").install();

// Provider scripts must be required before the DB harness so env memoisation sees both fake credential sets.
const { createRazorpayScript } = require("./support/razorpay-provider.cjs");
const { createStripeScript } = require("./support/stripe-provider.cjs");

const {
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");
const {
  countedStatements,
  textsOf,
} = require("./support/count-statements.cjs");
const { inFlight } = require("./support/in-flight.cjs");

const { REFUND_CLAIM_LEASE_SECONDS } = require("@/config/payments");
const {
  refundPayment,
  sweepRequiredRefunds,
} = require("@/services/payments/refunds");
const { readForm, readJson } = require("@/services/payments/transport");

const KOLKATA = "Asia/Kolkata";
const NOW = new Date("2027-06-15T06:00:00.000Z");
const STARTS_AT = new Date("2027-06-20T05:00:00.000Z");
const ENDS_AT = new Date("2027-06-20T06:00:00.000Z");

const observed = {};
let slotOffset = 0;

async function addCancelledBooking(serviceId) {
  slotOffset += 1;
  const startsAt = new Date(STARTS_AT.getTime() + slotOffset * 7_200_000);
  const endsAt = new Date(ENDS_AT.getTime() + slotOffset * 7_200_000);

  const [row] = await db
    .insert(schema.bookings)
    .values({
      serviceId,
      startsAt,
      endsAt,
      status: "cancelled",
      holdExpiresAt: null,
      customerName: "Ada Lovelace",
      customerEmail: "ada@example.com",
      customerPhone: "+919876543210",
    })
    .returning();

  return row;
}

async function addPaymentRow(bookingId, overrides = {}) {
  const [row] = await db
    .insert(schema.payments)
    .values({
      bookingId,
      provider: "razorpay",
      providerOrderId: `order_seed_${Math.random().toString(36).slice(2, 10)}`,
      providerPaymentId: `pay_seed_${Math.random().toString(36).slice(2, 10)}`,
      amount: 120000,
      currency: "INR",
      status: "captured",
      refundRequired: true,
      updatedAt: NOW,
      ...overrides,
    })
    .returning();

  return row;
}
