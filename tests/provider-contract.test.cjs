"use strict";

// The contract every payment provider implementation has to satisfy, and the negative control that
// gives it teeth.
//
// This file is written before either real provider exists and runs, in the default suite, against
// `FakeProvider` alone. Prompts 26 and 27 hand it Razorpay and Stripe by name; nothing about the
// contract changes when they do, which is the point of writing it first. An implementation is handed
// over as four things — how to build it, how to produce the deliveries its own verification has to
// accept and refuse, how to make its next order fail, and how to read back the requests it was handed
// — because each provider signs differently and a contract that built deliveries itself would be a
// second place a wire format is known.
//
// Which implementations a run exercises is read from the environment, so the negative control is a
// command rather than an edit:
//
//   node --test tests/provider-contract.test.cjs                          # the default, green
//   SLOTSYNC_CONTRACT_PROVIDERS=broken-amount node --test tests/…         # the control, red
//
// The control is registered here rather than kept in a scratch file, because a negative control that
// cannot be re-run is a claim about a run nobody can repeat.

const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const { createFakeProvider } = require("@/services/payments/fake");

const { providerDeliveries } = require("./support/provider-deliveries.cjs");
const {
  createRazorpayImplementation,
} = require("./support/razorpay-provider.cjs");
const { createScriptedProvider } = require("./support/scripted-provider.cjs");
const { createStripeImplementation } = require("./support/stripe-provider.cjs");

const ROOT = join(__dirname, "..");

const BOOKING_ID = "3f2b8c1e-6d4a-4f5b-9c2e-8a1d0e7f6b5c";
const OTHER_BOOKING_ID = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const PAYMENT_ID = "pay_contract_reference_one";
const OTHER_PAYMENT_ID = "pay_contract_reference_two";
const IDEMPOTENCY_KEY = "7d6c5b4a-3f2e-4d1c-8b0a-9f8e7d6c5b4a:1";

// One order request, used by every case that asks for an order. The amount and currency are the ones a
// service row would carry: integer minor units, and uppercase because that is what char(3) stores.
const orderRequest = (overrides = {}) => ({
  bookingId: BOOKING_ID,
  amount: 120000,
  currency: "INR",
  description: "Haircut",
  ...overrides,
});

const refundRequest = (overrides = {}) => ({
  bookingId: BOOKING_ID,
  providerPaymentId: PAYMENT_ID,
  amount: 120000,
  currency: "INR",
  idempotencyKey: IDEMPOTENCY_KEY,
  ...overrides,
});

const ORDER_FAILURE_REASONS = [
  "timeout",
  "refused",
  "unavailable",
  "malformed",
  "duplicate",
  "not_configured",
];

const VERIFICATION_FAILURES = ["unsigned", "signature", "stale", "malformed"];

const EVENT_KINDS = [
  "captured",
  "expired",
  "failed",
  "refunded",
  "refund_failed",
  "unrecognised",
];

// A provider that answers with an amount its caller supplied instead of the one it was handed, and is
// wrong about nothing else. What the control measures is therefore exactly one thing: whether the
// contract notices a provider module becoming the place an amount quietly changes.
function createBrokenAmountProvider(broken) {
  const inner = createFakeProvider({ name: broken.name });
  const amount = broken.amount;

  return {
    provider: {
      name: inner.name,
      supportsCurrency: (currency) => inner.supportsCurrency(currency),
      verifyDelivery: (delivery) => inner.verifyDelivery(delivery),
      // Everything but the amount is passed straight through: a first draft of this stub also invented
      // its own order reference and swallowed a scripted failure, which made the control fail three
      // cases instead of one and so measured less, not more. Isolating the defect is what makes the
      // count mean something.
      async createOrder(request) {
        const result = await inner.createOrder(request);

        return result.ok
          ? { ok: true, order: { ...result.order, amount } }
          : result;
      },
      createRefund: (request) => inner.createRefund(request),
    },
    deliveries: () => providerDeliveries(inner),
    // Everything but the amount behaves, so what the control measures is whether the contract notices
    // this one defect and not whether a stub can be broken in six ways at once.
    failWith: (failure) => inner.failWith(failure),
    failRefundWith: (failure) => inner.failRefundWith(failure),
    refundWithStatus: (status) => inner.refundWithStatus(status),
    ordersOf: () => inner.orders,
    refundsOf: () => inner.refunds,
  };
}

// The refund twin of `createBrokenAmountProvider`: every order, currency, failure and webhook behaves,
// and only `createRefund` tampers with the echoed amount. Running with
// `SLOTSYNC_CONTRACT_PROVIDERS=broken-refund-amount` must fail on the refund amount case alone.
function createBrokenRefundAmountProvider(broken) {
  const inner = createFakeProvider({ name: broken.name });
  const amount = broken.amount;

  return {
    label: `broken-refund-amount (${broken.name})`,
    provider: {
      name: inner.name,
      supportsCurrency: (currency) => inner.supportsCurrency(currency),
      verifyDelivery: (delivery) => inner.verifyDelivery(delivery),
      createOrder: (request) => inner.createOrder(request),
      async createRefund(request) {
        const result = await inner.createRefund(request);

        return result.ok
          ? { ok: true, refund: { ...result.refund, amount } }
          : result;
      },
    },
    deliveries: () => providerDeliveries(inner),
    failWith: (failure) => inner.failWith(failure),
    failRefundWith: (failure) => inner.failRefundWith(failure),
    refundWithStatus: (status) => inner.refundWithStatus(status),
    ordersOf: () => inner.orders,
    refundsOf: () => inner.refunds,
  };
}

function fakeImplementation(name) {
  return () => {
    const inner = createFakeProvider({ name });

    return {
      label: `FakeProvider as ${name}`,
      provider: inner,
      deliveries: () => providerDeliveries(inner),
      failWith: (failure) => inner.failWith(failure),
      failRefundWith: (failure) => inner.failRefundWith(failure),
      refundWithStatus: (status) => inner.refundWithStatus(status),
      ordersOf: () => inner.orders,
      refundsOf: () => inner.refunds,
    };
  };
}

const IMPLEMENTATIONS = {
  fake: fakeImplementation("razorpay"),
  "fake-stripe": fakeImplementation("stripe"),
  scripted: () => createScriptedProvider({ name: "razorpay" }),
  "scripted-stripe": () =>
    createScriptedProvider({ name: "stripe", redirectUrl: true }),
  razorpay: () => createRazorpayImplementation(),
  stripe: () => createStripeImplementation(),
  "broken-amount": () =>
    createBrokenAmountProvider({ name: "razorpay", amount: 999 }),
  "broken-refund-amount": () =>
    createBrokenRefundAmountProvider({ name: "razorpay", amount: 999 }),
};

const REQUESTED = (
  process.env.SLOTSYNC_CONTRACT_PROVIDERS ??
  "fake,fake-stripe,scripted,scripted-stripe,razorpay,stripe"
)
  .split(",")
  .map((entry) => entry.trim())
  .filter((entry) => entry.length > 0);

const unknown = REQUESTED.filter((key) => IMPLEMENTATIONS[key] === undefined);

if (unknown.length > 0) {
  throw new Error(
    `SLOTSYNC_CONTRACT_PROVIDERS names implementations this file does not register: ${unknown.join(
      ", ",
    )}. Registered: ${Object.keys(IMPLEMENTATIONS).join(", ")}.`,
  );
}

// The contract itself. Everything below is asserted of every implementation handed over, and nothing
// in it names a provider, a URL, a header or an event type — an implementation brings its own.
function describeProviderContract({
  key,
  label,
  provider,
  deliveries,
  ordersOf,
  unscriptable,
}) {
  const fixture = deliveries(provider);

  describe(`${label}: an order`, () => {
    it("answers with the amount and the currency it was given", async () => {
      const result = await provider.createOrder(orderRequest());

      assert.equal(result.ok, true, JSON.stringify(result));
      assert.equal(
        result.order.amount,
        120000,
        "the amount that comes back is the amount that went in, so a provider module cannot be the place one quietly changes",
      );
      assert.equal(result.order.currency, "INR");

      // The same claim from the other side: what the provider was handed is what it recorded, so a
      // caller that supplied one amount and got another back is visible in the request too.
      const [request] = ordersOf(provider);

      assert.equal(request.amount, result.order.amount);
      assert.equal(request.currency, result.order.currency);
    });

    it("folds the currency to the stored case and leaves the amount an integer", async () => {
      // A provider that wants a lowercase code folds it on the way out and folds it back on the way in,
      // and the difference never reaches the ledger. char(3) stores uppercase and pads, so the shape
      // that comes back has to be the shape a comparison can be made in.
      const result = await provider.createOrder(
        orderRequest({ currency: " inr " }),
      );

      assert.equal(result.ok, true, JSON.stringify(result));
      assert.equal(result.order.currency, "INR");
      assert.equal(
        Number.isInteger(result.order.amount),
        true,
        "minor units are an integer count and never a float",
      );
    });

    it("answers with an order reference, and a second order gets a second one", async () => {
      const first = await provider.createOrder(orderRequest());
      const second = await provider.createOrder(
        orderRequest({ bookingId: OTHER_BOOKING_ID }),
      );

      assert.equal(first.ok, true);
      assert.equal(second.ok, true);
      assert.equal(typeof first.order.providerOrderId, "string");
      assert.ok(first.order.providerOrderId.length > 0);
      assert.notEqual(
        first.order.providerOrderId,
        second.order.providerOrderId,
        "two orders are two references, or the ledger cannot tell them apart",
      );
    });

    it("says where the customer pays, or says there is nowhere to go", async () => {
      const result = await provider.createOrder(orderRequest());

      assert.equal(result.ok, true);

      const { redirectUrl } = result.order;

      if (redirectUrl !== null) {
        // Absolute and https, because a provider page reached over http would carry a payment in the
        // clear and a relative one could not be handed to a browser as the place to go.
        const url = new URL(redirectUrl);

        assert.equal(url.protocol, "https:", redirectUrl);
        assert.ok(url.hostname.length > 0, redirectUrl);
      }

      // Whichever it is, it is the same answer every time for one provider: a consumer cannot be
      // written to handle both a page and a script for the same implementation.
      const again = await provider.createOrder(
        orderRequest({ bookingId: OTHER_BOOKING_ID }),
      );

      assert.equal(again.ok, true);
      assert.equal(again.order.redirectUrl === null, redirectUrl === null);
    });

    it("is asked for four things, and none of them is a customer detail", async () => {
      await provider.createOrder(orderRequest());

      const [request] = ordersOf(provider).slice(-1);

      assert.deepEqual(Object.keys(request).sort(), [
        "amount",
        "bookingId",
        "currency",
        "description",
      ]);

      // The no-PII rule, enforced at the interface rather than remembered at the call site: there is no
      // field to put an email, a phone number or a customer's name in, so nothing can send one.
      const serialised = JSON.stringify(request);

      assert.ok(!serialised.includes("@"), serialised);
      assert.ok(!/[A-Za-z]{3}["']?\s*:\s*["']?\+?\d{7,}/.test(serialised));
      assert.ok(!/customerName|customerEmail|customerPhone/i.test(serialised));
    });

    it("answers a failure rather than throwing one", async () => {
      const declared = Object.entries(unscriptable ?? {});

      for (const reason of ORDER_FAILURE_REASONS) {
        const assertedIn = declared.find(([name]) => name === reason)?.[1];

        // A reason an implementation cannot produce through a transport is skipped here only if it names
        // the file that asserts it instead, and that file has to exist: a declaration pointing at nothing
        // would be a silent hole in the contract, which is worse than no declaration at all.
        if (assertedIn !== undefined) {
          assert.ok(
            existsSync(join(ROOT, assertedIn)),
            `${reason}: declared as asserted in ${assertedIn}, which does not exist`,
          );

          continue;
        }

        // A fresh instance per reason, so the scripting does not leak into the cases that share one.
        const instance = IMPLEMENTATIONS[key]();

        instance.failWith({ reason, message: "the provider said no" });

        const result = await instance.provider.createOrder(orderRequest());

        assert.equal(result.ok, false, reason);
        assert.equal(result.failure.reason, reason);
        assert.ok(
          ORDER_FAILURE_REASONS.includes(result.failure.reason),
          "a reason this application has a sentence for",
        );
      }
    });
  });

  describe(`${label}: which currencies it can charge`, () => {
    it("answers a boolean, and answers the same one twice", () => {
      for (const currency of ["INR", "USD", "ZZZ", "", "INRU", "inr"]) {
        const first = provider.supportsCurrency(currency);
        const second = provider.supportsCurrency(currency);

        assert.equal(typeof first, "boolean", currency);
        assert.equal(first, second, `${currency}: a stable answer`);
      }
    });

    it("refuses something that is not a currency code", () => {
      // Three letters is not the test either — Intl formats a well-formed code it has never heard of —
      // but a code that is not three letters is not a currency, and a provider that said it could
      // charge one would be answering a question nobody asked.
      assert.equal(provider.supportsCurrency(""), false);
      assert.equal(provider.supportsCurrency("IN"), false);
      assert.equal(provider.supportsCurrency("INRU"), false);
      assert.equal(provider.supportsCurrency("   "), false);
    });
  });

  describe(`${label}: a webhook delivery`, () => {
    it("verifies its own delivery and hands back the four facts", () => {
      const result = provider.verifyDelivery(fixture.valid());

      assert.equal(result.ok, true, JSON.stringify(result));
      assert.equal(result.event.providerEventId, fixture.facts.providerEventId);
      assert.equal(result.event.providerOrderId, fixture.facts.providerOrderId);
      assert.equal(
        result.event.providerPaymentId,
        fixture.facts.providerPaymentId,
      );
      assert.equal(result.event.amount, fixture.facts.amount);
      assert.equal(result.event.currency, fixture.facts.currency);
      assert.ok(EVENT_KINDS.includes(result.event.kind));
      assert.equal(typeof result.event.eventType, "string");
      assert.ok(result.event.eventType.length > 0);
    });

    it("refuses all four ways a delivery can fail to verify, without throwing", () => {
      const expected = {
        tampered: "signature",
        unsigned: "unsigned",
        wrongSecret: "signature",
        stale: "stale",
        malformed: "malformed",
      };

      for (const [category, reason] of Object.entries(expected)) {
        const result = provider.verifyDelivery(fixture[category]());

        assert.equal(result.ok, false, `${category} must be refused`);
        assert.equal(
          result.reason,
          reason,
          `${category}: the refusal names what was wrong with it`,
        );
        assert.ok(VERIFICATION_FAILURES.includes(result.reason));
      }
    });

    it("reads nothing out of a delivery it refused", () => {
      // A tampered body may contain anything at all, so the order matters: the signature is checked
      // against the bytes before the bytes are parsed, and a refusal is not a partial read.
      const before = provider.verified?.length ?? 0;

      for (const category of ["tampered", "unsigned", "wrongSecret", "stale"]) {
        assert.equal(provider.verifyDelivery(fixture[category]()).ok, false);
      }

      assert.equal(
        provider.verified?.length ?? before,
        before,
        "a refused delivery left nothing behind",
      );
    });

    it("answers an event with no amount as no amount, and not as zero", () => {
      const result = provider.verifyDelivery(fixture.noAmount());

      assert.equal(result.ok, true, JSON.stringify(result));
      assert.equal(
        result.event.amount,
        undefined,
        "a missing amount and an amount of nothing are different facts, and only one can be compared with a stored row",
      );
      assert.ok(EVENT_KINDS.includes(result.event.kind));
    });

    it("answers an order it never issued, and an event it has no rule for", () => {
      const unknownOrder = provider.verifyDelivery(fixture.unknownOrder());

      assert.equal(unknownOrder.ok, true);
      assert.equal(unknownOrder.event.providerOrderId, "order_never_made");

      const unrecognised = provider.verifyDelivery(fixture.unrecognised());

      assert.equal(unrecognised.ok, true, JSON.stringify(unrecognised));
      assert.equal(
        unrecognised.event.kind,
        "unrecognised",
        "an event with no rule is acknowledged and acted on by nothing, rather than guessed at",
      );
      assert.equal(unrecognised.event.eventType, fixture.unrelatedEventType);
    });

    it("answers the same facts for a replayed delivery", () => {
      // Both deliveries verify, and both produce the same event identifier, which is what makes the
      // unique constraint on (provider, provider_event_id) the thing that decides a replay rather than
      // anything a provider module does.
      const first = provider.verifyDelivery(fixture.valid());
      const second = provider.verifyDelivery(fixture.replayOf());

      assert.equal(first.ok, true);
      assert.equal(second.ok, true);
      assert.equal(first.event.providerEventId, second.event.providerEventId);
      assert.deepEqual(first.event, second.event);
    });

    it("folds a currency to the stored case on the way in as well", () => {
      const result = provider.verifyDelivery(fixture.valid());

      assert.equal(result.ok, true);
      assert.equal(
        result.event.currency,
        result.event.currency?.toUpperCase(),
        "a comparison with payments.currency is between two uppercase shapes",
      );
      assert.equal(
        result.event.amount === undefined ||
          Number.isInteger(result.event.amount),
        true,
      );
    });
  });
}

function describeRefundContract({
  key,
  label,
  provider,
  deliveries,
  refundsOf,
  unscriptable,
}) {
  const fixture = deliveries(provider);

  describe(`${label}: a refund`, () => {
    it("answers with the amount and folded currency it was given", async () => {
      const result = await provider.createRefund(
        refundRequest({ currency: " inr " }),
      );

      assert.equal(result.ok, true, JSON.stringify(result));
      assert.equal(
        result.refund.amount,
        120000,
        "a refund module cannot quietly change the amount it was asked to return",
      );
      assert.equal(result.refund.currency, "INR");
      assert.equal(Number.isInteger(result.refund.amount), true);

      const [recorded] = refundsOf(provider).slice(-1);

      assert.equal(recorded.amount, result.refund.amount);
      assert.equal(
        recorded.currency.trim().toUpperCase(),
        result.refund.currency,
      );
    });

    it("distinguishes settled and pending refunds, and gives distinct refund references", async () => {
      const settledInstance = IMPLEMENTATIONS[key]();
      const first =
        await settledInstance.provider.createRefund(refundRequest());
      const second = await settledInstance.provider.createRefund(
        refundRequest({
          bookingId: OTHER_BOOKING_ID,
          providerPaymentId: OTHER_PAYMENT_ID,
          idempotencyKey: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d:1",
        }),
      );

      assert.equal(first.ok, true, JSON.stringify(first));
      assert.equal(second.ok, true, JSON.stringify(second));
      assert.equal(first.refund.status, "settled");
      assert.equal(typeof first.refund.providerRefundId, "string");
      assert.ok(first.refund.providerRefundId.length > 0);
      assert.notEqual(
        first.refund.providerRefundId,
        second.refund.providerRefundId,
      );

      const pendingInstance = IMPLEMENTATIONS[key]();

      pendingInstance.refundWithStatus("pending");

      const pending =
        await pendingInstance.provider.createRefund(refundRequest());

      assert.equal(pending.ok, true, JSON.stringify(pending));
      assert.equal(pending.refund.status, "pending");
      assert.equal(typeof pending.refund.providerRefundId, "string");
      assert.ok(pending.refund.providerRefundId.length > 0);
    });

    it("is asked for five things, and none of them is a customer detail", async () => {
      await provider.createRefund(refundRequest());

      const [request] = refundsOf(provider).slice(-1);

      assert.deepEqual(Object.keys(request).sort(), [
        "amount",
        "bookingId",
        "currency",
        "idempotencyKey",
        "providerPaymentId",
      ]);

      const serialised = JSON.stringify(request);

      assert.ok(!serialised.includes("@"), serialised);
      assert.ok(!/customerName|customerEmail|customerPhone/i.test(serialised));
    });

    it("answers every refund failure as a typed result rather than throwing", async () => {
      const declared = Object.entries(unscriptable ?? {});

      for (const reason of ORDER_FAILURE_REASONS) {
        const assertedIn = declared.find(([name]) => name === reason)?.[1];

        if (assertedIn !== undefined) {
          assert.ok(
            existsSync(join(ROOT, assertedIn)),
            `${reason}: declared as asserted in ${assertedIn}, which does not exist`,
          );

          continue;
        }

        const instance = IMPLEMENTATIONS[key]();

        instance.failRefundWith({
          reason,
          message: "the provider refused the refund",
        });

        const result = await instance.provider.createRefund(refundRequest());

        assert.equal(result.ok, false, reason);
        assert.equal(result.failure.reason, reason);
        assert.ok(ORDER_FAILURE_REASONS.includes(result.failure.reason));
      }
    });

    it("verifies both settled and failed refund webhook deliveries", () => {
      const settled = provider.verifyDelivery(fixture.refunded());

      assert.equal(settled.ok, true, JSON.stringify(settled));
      assert.equal(settled.event.kind, "refunded");
      assert.equal(
        settled.event.providerEventId,
        fixture.refundFacts.providerEventId,
      );
      assert.equal(
        settled.event.providerPaymentId,
        fixture.refundFacts.providerPaymentId,
      );
      assert.equal(
        settled.event.providerRefundId,
        fixture.refundFacts.providerRefundId,
      );
      assert.equal(settled.event.amount, fixture.refundFacts.amount);
      assert.equal(settled.event.currency, fixture.refundFacts.currency);

      const failed = provider.verifyDelivery(fixture.refundFailed());

      assert.equal(failed.ok, true, JSON.stringify(failed));
      assert.equal(failed.event.kind, "refund_failed");
      assert.equal(
        failed.event.providerEventId,
        fixture.refundFailedFacts.providerEventId,
      );
      assert.equal(
        failed.event.providerPaymentId,
        fixture.refundFailedFacts.providerPaymentId,
      );
      assert.equal(
        failed.event.providerRefundId,
        fixture.refundFailedFacts.providerRefundId,
      );
      assert.equal(failed.event.amount, fixture.refundFailedFacts.amount);
      assert.equal(failed.event.currency, fixture.refundFailedFacts.currency);
    });
  });
}

for (const key of REQUESTED) {
  const implementation = IMPLEMENTATIONS[key]();

  describeProviderContract({ key, ...implementation });
  describeRefundContract({ key, ...implementation });
}
