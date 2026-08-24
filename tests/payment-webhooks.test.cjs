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

function requestFor(delivery, provider, overrides = {}) {
  const headers = new Headers();
  const signatureName =
    provider === "razorpay"
      ? RAZORPAY_SIGNATURE_HEADER
      : STRIPE_SIGNATURE_HEADER;
  const signature = Object.hasOwn(overrides, "signature")
    ? overrides.signature
    : delivery.signature;

  if (signature !== undefined) headers.set(signatureName, signature);
  if (provider === "razorpay") {
    const eventId =
      overrides.eventIdHeader === undefined
        ? delivery.eventIdHeader
        : overrides.eventIdHeader;
    if (eventId !== undefined) headers.set(RAZORPAY_EVENT_ID_HEADER, eventId);
  }

  return new Request(`https://slot-sync.example/api/webhooks/${provider}`, {
    method: "POST",
    headers,
    body:
      overrides.rawBody === undefined ? delivery.rawBody : overrides.rawBody,
  });
}

async function send(provider, request) {
  return (provider === "razorpay" ? razorpayPost : stripePost)(request);
}

function deliveries(provider) {
  if (provider === "razorpay")
    return razorpay.razorpayDeliveries({ now: () => new Date(NOW) });
  return {
    tampered: () => stripe.stripeDelivery({ created: NOW, tamper: true }),
    unsigned: () =>
      stripe.stripeDelivery({ created: NOW, omitSignature: true }),
    wrongSecret: () =>
      stripe.stripeDelivery({
        created: NOW,
        secret: `${stripe.WEBHOOK_SECRET}wrong`,
      }),
    stale: () =>
      stripe.stripeDelivery({
        created: new Date(NOW.getTime() - 360_000),
        receivedAt: NOW,
      }),
    malformed: () =>
      stripe.stripeDelivery({
        created: NOW,
        rawBody: JSON.stringify({ not: "an event" }),
      }),
    valid: () => stripe.stripeDelivery({ created: NOW }),
  };
}

function liveDelivery(provider) {
  return deliveries(provider).valid();
}

async function noWebhookWrites() {
  assert.equal((await db.select().from(schema.webhookEvents)).length, 0);
  const [booking] = await db.select().from(schema.bookings);
  const [payment] = await db.select().from(schema.payments);
  assert.equal(booking.status, "pending");
  assert.equal(payment.status, "created");
}

