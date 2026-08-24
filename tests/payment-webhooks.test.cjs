"use strict";

// Exercise the public route handlers with the provider modules' own signed wire fixtures. The helpers
// assign fake credentials before the harness resolves env; no request uses the network.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { after, beforeEach, describe, it } = require("node:test");
const { eq } = require("drizzle-orm");

require("./support/load-typescript.cjs").install();
const razorpay = require("./support/razorpay-provider.cjs");
const stripe = require("./support/stripe-provider.cjs");
const {
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");
const {
  RAZORPAY_EVENT_ID_HEADER,
  RAZORPAY_SIGNATURE_HEADER,
} = require("@/services/payments/razorpay");
const { STRIPE_SIGNATURE_HEADER } = require("@/services/payments/stripe");
const {
  createWebhookHandler: createRazorpayHandler,
} = require("@/app/api/webhooks/razorpay/route");
const {
  createWebhookHandler: createStripeHandler,
} = require("@/app/api/webhooks/stripe/route");

const NOW = new Date("2027-08-01T12:00:00.000Z");
let service;
let serial = 0;
const rejections = [];
const razorpayPost = createRazorpayHandler({
  now: () => new Date(NOW),
  observeRejection: (entry) => rejections.push(entry),
});
const stripePost = createStripeHandler({
  now: () => new Date(NOW),
  observeRejection: (entry) => rejections.push(entry),
});

after(close);

beforeEach(async () => {
  rejections.length = 0;
  await emptyEveryTable();
  await seedBusiness("Asia/Kolkata");
  service = await addService({
    name: "Webhook fixture",
    durationMinutes: 60,
    price: 120000,
    currency: "INR",
  });
});

async function fixture(provider, orderId, paymentId) {
  const index = serial++;
  const startsAt = new Date(Date.UTC(2027, 7, 10, 9 + index, 0));
  const [booking] = await db
    .insert(schema.bookings)
    .values({
      serviceId: service.id,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 3_600_000),
      customerName: "Webhook Customer",
      customerEmail: "pii@example.com",
      customerPhone: "+919876543210",
      status: "pending",
      holdExpiresAt: new Date(NOW.getTime() + 600_000),
    })
    .returning();
  const [payment] = await db
    .insert(schema.payments)
    .values({
      bookingId: booking.id,
      provider,
      providerOrderId: orderId,
      amount: 120000,
      currency: provider === "stripe" ? "USD" : "INR",
      status: "created",
    })
    .returning();

  return { booking, payment, paymentId };
}
