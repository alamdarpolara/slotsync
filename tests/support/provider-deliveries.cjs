"use strict";

// The six categories of webhook delivery the contract asks every implementation for, and the fixture
// that builds them. Shared because two implementations need it — `FakeProvider`, and the provider built
// on a scripted transport — and a second copy would be a second way for the two to drift apart.
//
// A fixture is handed the thing that has to verify its own deliveries, which is what makes it work for
// any scheme: the fixture knows the six categories, and the signer knows how to sign one.

const {
  FAKE_EVENT_TYPES,
  FAKE_WEBHOOK_SECRET,
} = require("@/services/payments/fake");

const ORDER_ID = "order_contract_one";
const PAYMENT_ID = "pay_contract_one";
const REFUND_ID = "rfnd_contract_one";

// The facts a captured delivery carries, which are the four confirmation needs plus the event's own
// name. Integer minor units and an uppercase currency, because that is what `payments` stores and what a
// comparison against it has to be made in.
const CAPTURED_FACTS = {
  providerEventId: "event_contract_one",
  eventType: FAKE_EVENT_TYPES.captured,
  kind: "captured",
  providerOrderId: ORDER_ID,
  amount: 120000,
  currency: "INR",
};

const REFUNDED_FACTS = {
  providerEventId: "event_contract_refund_settled",
  eventType: FAKE_EVENT_TYPES.refunded,
  kind: "refunded",
  providerPaymentId: PAYMENT_ID,
  providerRefundId: REFUND_ID,
  amount: 120000,
  currency: "INR",
};

const REFUND_FAILED_FACTS = {
  providerEventId: "event_contract_refund_failed",
  eventType: FAKE_EVENT_TYPES.refundFailed,
  kind: "refund_failed",
  providerPaymentId: PAYMENT_ID,
  providerRefundId: REFUND_ID,
  amount: 120000,
  currency: "INR",
};

// `signer` is anything with `deliveryFor` and `sign` — a `FakeProvider`, or a provider that delegates
// verification to one.
function providerDeliveries(signer) {
  const build = (options, overrides = {}) =>
    signer.deliveryFor({ ...CAPTURED_FACTS, ...overrides }, options);

  return {
    facts: CAPTURED_FACTS,
    refundFacts: REFUNDED_FACTS,
    refundFailedFacts: REFUND_FAILED_FACTS,
    // The signer's own vocabulary, so the contract can ask for an event it has no rule for without
    // naming either real provider's event types.
    unrelatedEventType: FAKE_EVENT_TYPES.unrelated,
    // A delivery this implementation's own verification accepts.
    valid: () => build({}),
    refunded: () => signer.deliveryFor(REFUNDED_FACTS, {}),
    refundFailed: () => signer.deliveryFor(REFUND_FAILED_FACTS, {}),
    // One digit changed after signing, and the JSON left well-formed: a tampered body and a malformed
    // one are different refusals.
    tampered: () => build({ tamper: true }),
    unsigned: () => build({ omitSignature: true }),
    wrongSecret: () => build({ secret: `${FAKE_WEBHOOK_SECRET}_rotated` }),
    // A day apart, which is outside every window this feature uses — Stripe's 300 seconds and
    // Razorpay's 86400 — so one fixture is stale for both.
    stale: () =>
      build({
        createdAt: new Date("2027-06-15T10:00:00.000Z"),
        receivedAt: new Date("2027-06-16T10:00:00.000Z"),
      }),
    // Signed correctly over bytes that are not the shape claimed, which is a different refusal from a
    // bad signature: the body parsed, and then was not an event.
    malformed: () => {
      const rawBody = JSON.stringify({ not: "an event" });

      return {
        rawBody,
        signature: signer.sign(rawBody),
        eventIdHeader: "event_contract_malformed",
        receivedAt: new Date(),
      };
    },
    // Verified, and carrying no amount at all — an event about something other than a capture.
    noAmount: () =>
      build(
        { omitEventIdHeader: true },
        {
          providerEventId: "event_contract_no_amount",
          eventType: FAKE_EVENT_TYPES.expired,
          kind: "expired",
          amount: undefined,
          currency: undefined,
        },
      ),
    // Verified, and about an order this application never made.
    unknownOrder: () =>
      build(
        {},
        {
          providerEventId: "event_contract_unknown_order",
          providerOrderId: "order_never_made",
        },
      ),
    // Verified, an event type it has no rule for.
    unrecognised: () =>
      build(
        { omitEventIdHeader: true },
        {
          providerEventId: "event_contract_unrecognised",
          eventType: FAKE_EVENT_TYPES.unrelated,
          kind: "unrecognised",
        },
      ),
    // The same event delivered twice, which is what a provider's retry looks like.
    replayOf: () => build({}),
  };
}

module.exports = {
  CAPTURED_FACTS,
  ORDER_ID,
  PAYMENT_ID,
  REFUNDED_FACTS,
  REFUND_FAILED_FACTS,
  REFUND_ID,
  providerDeliveries,
};
