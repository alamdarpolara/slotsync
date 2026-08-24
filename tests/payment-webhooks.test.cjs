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

for (const provider of ["razorpay", "stripe"]) {
  describe(`${provider} webhook route`, () => {
    it("accepts a signature over the exact raw bytes and confirms the matching payment", async () => {
      const facts =
        provider === "razorpay"
          ? razorpay.CAPTURED_FACTS
          : stripe.COMPLETED_FACTS;
      const { booking, payment } = await fixture(
        provider,
        facts.providerOrderId,
        facts.providerPaymentId,
      );
      const delivery = liveDelivery(provider);
      const response = await send(
        provider,
        requestFor(delivery, provider, {
          eventIdHeader:
            provider === "razorpay" ? "event_only_from_header" : undefined,
        }),
      );

      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { received: true });
      const [savedBooking] = await db.select().from(schema.bookings);
      const [savedPayment] = await db.select().from(schema.payments);
      const [savedEvent] = await db.select().from(schema.webhookEvents);
      assert.equal(savedBooking.id, booking.id);
      assert.equal(savedBooking.status, "confirmed");
      assert.equal(savedPayment.id, payment.id);
      assert.equal(savedPayment.status, "captured");
      assert.equal(savedPayment.providerPaymentId, facts.providerPaymentId);
      assert.equal(savedEvent.provider, provider);
      assert.equal(
        savedEvent.providerEventId,
        provider === "razorpay"
          ? "event_only_from_header"
          : facts.providerEventId,
      );
      assert.equal(savedEvent.outcome, "confirmed");
      assert.equal("rawBody" in savedEvent, false);
      assert.equal("payload" in savedEvent, false);
      assert.equal(savedEvent.customerEmail, undefined);
    });

    it("refuses tampered, unsigned, wrong-secret, stale and signed-malformed deliveries without writes", async () => {
      const candidates = deliveries(provider);
      const { booking } = await fixture(
        provider,
        provider === "razorpay"
          ? razorpay.CAPTURED_FACTS.providerOrderId
          : stripe.COMPLETED_FACTS.providerOrderId,
        provider === "razorpay"
          ? razorpay.CAPTURED_FACTS.providerPaymentId
          : stripe.COMPLETED_FACTS.providerPaymentId,
      );
      const cases = [
        ["tampered", candidates.tampered(), "signature_failure"],
        ["unsigned", candidates.unsigned(), "signature_failure"],
        ["wrongSecret", candidates.wrongSecret(), "signature_failure"],
        ["stale", candidates.stale(), "stale"],
        ["malformed", candidates.malformed(), "malformed"],
      ];

      let expectedBody;
      for (const [label, delivery, reasonClass] of cases) {
        const beforeLogs = rejections.length;
        const response = await send(provider, requestFor(delivery, provider));
        const body = await response.json();
        assert.equal(response.status, 400, label);
        assert.deepEqual(body, { error: "invalid_webhook" }, label);
        if (expectedBody === undefined) expectedBody = body;
        assert.deepEqual(
          body,
          expectedBody,
          `${label} has the same response body`,
        );
        assert.deepEqual(
          rejections.slice(beforeLogs),
          [{ provider, reasonClass }],
          `${label} logs only its fixed reason class`,
        );
        await noWebhookWrites();
      }

      const after = await db.select().from(schema.bookings);
      assert.equal(after[0].id, booking.id);
    });

    it("refuses a missing signature header before writing", async () => {
      const delivery = liveDelivery(provider);
      await fixture(
        provider,
        provider === "razorpay"
          ? razorpay.CAPTURED_FACTS.providerOrderId
          : stripe.COMPLETED_FACTS.providerOrderId,
        provider === "razorpay"
          ? razorpay.CAPTURED_FACTS.providerPaymentId
          : stripe.COMPLETED_FACTS.providerPaymentId,
      );
      const response = await send(
        provider,
        requestFor(delivery, provider, { signature: undefined }),
      );

      assert.equal(response.status, 400);
      assert.deepEqual(rejections, [
        { provider, reasonClass: "signature_failure" },
      ]);
      await noWebhookWrites();
    });

    it("records a verified non-capture as ignored without changing a booking", async () => {
      const facts =
        provider === "razorpay"
          ? razorpay.CAPTURED_FACTS
          : stripe.COMPLETED_FACTS;
      await fixture(provider, facts.providerOrderId, facts.providerPaymentId);
      const delivery = candidatesUnrecognised(provider);
      const request = requestFor(delivery, provider, {
        // Razorpay requires its documented event-id header; Stripe takes the id from the body.
        eventIdHeader:
          provider === "razorpay" ? "event_route_unrecognised" : undefined,
      });
      const response = await send(provider, request);

      assert.equal(response.status, 200);
      const [booking] = await db.select().from(schema.bookings);
      const [payment] = await db.select().from(schema.payments);
      const [event] = await db.select().from(schema.webhookEvents);
      assert.equal(booking.status, "pending");
      assert.equal(payment.status, "created");
      assert.equal(event.outcome, "ignored");
      assert.equal(event.bookingId, null);
    });

    it("auto-refunds a late capture on a cancelled hold post-commit and stays 200 even if the provider fails", async () => {
      const facts =
        provider === "razorpay"
          ? razorpay.CAPTURED_FACTS
          : stripe.COMPLETED_FACTS;
      const script =
        provider === "razorpay"
          ? razorpay.createRazorpayScript()
          : stripe.createStripeScript();
      if (provider === "stripe") {
        script.expectRefundCurrency("USD");
      }

      const handler =
        provider === "razorpay"
          ? createRazorpayHandler({
              now: () => new Date(NOW),
              transport: script.transport,
            })
          : createStripeHandler({
              now: () => new Date(NOW),
              transport: script.transport,
            });

      const { booking } = await fixture(
        provider,
        facts.providerOrderId,
        facts.providerPaymentId,
      );
      await db
        .update(schema.bookings)
        .set({ status: "cancelled", holdExpiresAt: null })
        .where(eq(schema.bookings.id, booking.id));

      const response = await handler(
        requestFor(liveDelivery(provider), provider),
      );

      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { received: true });
      assert.equal(script.requests.length, 1);

      const [savedPayment] = await db.select().from(schema.payments);
      assert.equal(savedPayment.status, "refunded");
      assert.equal(savedPayment.refundRequired, false);
      assert.ok(typeof savedPayment.providerRefundId === "string");

      // And when the outbound refund call fails (503), the webhook still answers 200 and keeps refund_required = true.
      await emptyEveryTable();
      await seedBusiness("Asia/Kolkata");
      service = await addService({
        name: "Webhook fixture retry",
        durationMinutes: 60,
        price: 120000,
        currency: "INR",
      });

      const failingScript =
        provider === "razorpay"
          ? razorpay.createRazorpayScript()
          : stripe.createStripeScript();
      failingScript.failWith({ reason: "unavailable", message: "503" });

      const failingHandler =
        provider === "razorpay"
          ? createRazorpayHandler({
              now: () => new Date(NOW),
              transport: failingScript.transport,
            })
          : createStripeHandler({
              now: () => new Date(NOW),
              transport: failingScript.transport,
            });

      const second = await fixture(
        provider,
        facts.providerOrderId,
        facts.providerPaymentId,
      );
      await db
        .update(schema.bookings)
        .set({ status: "expired", holdExpiresAt: null })
        .where(eq(schema.bookings.id, second.booking.id));

      const secondResponse = await failingHandler(
        requestFor(liveDelivery(provider), provider),
      );

      assert.equal(secondResponse.status, 200);
      assert.deepEqual(await secondResponse.json(), { received: true });

      const [queuedPayment] = await db.select().from(schema.payments);
      assert.equal(queuedPayment.status, "captured");
      assert.equal(queuedPayment.refundRequired, true);
      assert.equal(queuedPayment.providerRefundId, null);
    });

    it("reconciles verified refunded and refund_failed webhook deliveries", async () => {
      const facts =
        provider === "razorpay"
          ? razorpay.CAPTURED_FACTS
          : stripe.COMPLETED_FACTS;
      const refundFacts =
        provider === "razorpay"
          ? razorpay.REFUNDED_FACTS
          : stripe.REFUNDED_FACTS;
      const refundFailedFacts =
        provider === "razorpay"
          ? razorpay.REFUND_FAILED_FACTS
          : stripe.REFUND_FAILED_FACTS;

      const { booking, payment } = await fixture(
        provider,
        facts.providerOrderId,
        facts.providerPaymentId,
      );
      await db
        .update(schema.bookings)
        .set({ status: "cancelled", holdExpiresAt: null })
        .where(eq(schema.bookings.id, booking.id));
      await db
        .update(schema.payments)
        .set({
          status: "captured",
          providerPaymentId: refundFacts.providerPaymentId,
          providerRefundId: refundFacts.providerRefundId,
          refundRequired: true,
        })
        .where(eq(schema.payments.id, payment.id));

      const settledDelivery =
        provider === "razorpay"
          ? razorpay.razorpayDeliveries({ now: () => new Date(NOW) }).refunded()
          : stripe.stripeDelivery({
              created: NOW,
              providerEventId: refundFacts.providerEventId,
              eventType: refundFacts.eventType,
              refundStatus: "succeeded",
            });

      const settledRes = await send(
        provider,
        requestFor(settledDelivery, provider),
      );
      assert.equal(settledRes.status, 200);

      const [afterSettled] = await db.select().from(schema.payments);
      assert.equal(afterSettled.status, "refunded");
      assert.equal(afterSettled.refundRequired, false);
      assert.equal(afterSettled.providerRefundId, refundFacts.providerRefundId);

      const failedDelivery =
        provider === "razorpay"
          ? razorpay
              .razorpayDeliveries({ now: () => new Date(NOW) })
              .refundFailed()
          : stripe.stripeDelivery({
              created: NOW,
              providerEventId: refundFailedFacts.providerEventId,
              eventType: refundFailedFacts.eventType,
              refundStatus: "failed",
            });

      const failedRes = await send(
        provider,
        requestFor(failedDelivery, provider),
      );
      assert.equal(failedRes.status, 200);

      const [afterFailed] = await db.select().from(schema.payments);
      assert.equal(afterFailed.status, "captured");
      assert.equal(afterFailed.refundRequired, true);
      assert.equal(afterFailed.providerRefundId, null);
      assert.equal(afterFailed.refundAttempt, 2);
    });
  });
}

function candidatesUnrecognised(provider) {
  if (provider === "razorpay") {
    const facts = razorpay.CAPTURED_FACTS;
    const rawBody = JSON.stringify({
      entity: "event",
      event: razorpay.UNRELATED_EVENT_TYPE,
      created_at: Math.floor(NOW.getTime() / 1000),
      id: "event_body_unused",
      payload: {
        payment: {
          entity: {
            id: facts.providerPaymentId,
            order_id: facts.providerOrderId,
            amount: facts.amount,
            currency: facts.currency,
          },
        },
      },
    });
    return {
      rawBody,
      signature: razorpay.sign(rawBody),
      eventIdHeader: "event_route_unrecognised",
    };
  }

  return stripe.stripeDelivery({
    created: NOW,
    eventType: stripe.UNRELATED_EVENT_TYPE,
    providerEventId: "evt_route_unrecognised",
  });
}

describe("webhook route boundary", () => {
  it("exposes both handlers publicly and does not import or spend the limiter", () => {
    for (const relative of [
      "src/app/api/webhooks/razorpay/route.ts",
      "src/app/api/webhooks/stripe/route.ts",
    ]) {
      const source = fs.readFileSync(
        path.join(process.cwd(), relative),
        "utf8",
      );
      assert.match(
        source,
        /export const POST = createWebhookHandler\(\)/,
        relative,
      );
      assert.doesNotMatch(source, /requireOwner|auth\(|clerk/i, relative);
      assert.doesNotMatch(source, /@\/proxy|takeRequest|rateLimit/i, relative);
    }
  });
});
