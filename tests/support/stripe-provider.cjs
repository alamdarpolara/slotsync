"use strict";

// `StripeProvider` on a scripted transport, plus the six categories of delivery its own verification has
// to accept and refuse, built in Stripe's real wire shape.
//
// The credentials are obviously fake and are **assigned rather than defaulted**, so this file behaves the
// same on a machine whose `.env` holds real Stripe test keys and on one that holds none. A test that used
// the machine's own keys would be a test that only passed for one operator, and would put a real
// credential one careless assertion message away from a log.

const { createHmac } = require("node:crypto");

const {
  STRIPE_SIGNATURE_HEADER,
  createStripeProvider,
} = require("@/services/payments/stripe");
const { readForm } = require("@/services/payments/transport");

const { createProviderScript } = require("./provider-script.cjs");

const SECRET_KEY = "sk_test_ScriptedSecretKey";
const WEBHOOK_SECRET = "whsec_ScriptedSigningSecret";
const APP_URL = "https://scripted.slotsync.example";

// A fixed instant, so `expires_at` is exactly the floor above a known time and a case can assert the
// number rather than a range.
const PINNED_NOW = new Date("2027-06-15T10:00:00.000Z");

process.env.STRIPE_SECRET_KEY = SECRET_KEY;
process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
process.env.APP_URL = APP_URL;

const SESSION_ID = "cs_test_contract_one";
const PAYMENT_ID = "pi_scripted_one";
const REFUND_ID = "re_scripted_one";

// The facts a completed delivery carries. The currency is uppercase because that is what the provider
// folds it to, while the wire body carries it lowercase — so the fixture asserts the fold rather than
// assuming it.
const COMPLETED_FACTS = {
  providerEventId: "evt_scripted_one",
  providerPaymentId: PAYMENT_ID,
  eventType: "checkout.session.completed",
  kind: "captured",
  providerOrderId: SESSION_ID,
  amount: 120000,
  currency: "USD",
};

const REFUNDED_FACTS = {
  providerEventId: "evt_scripted_refund_settled",
  eventType: "refund.created",
  kind: "refunded",
  providerPaymentId: PAYMENT_ID,
  providerRefundId: REFUND_ID,
  amount: 120000,
  currency: "USD",
};

const REFUND_FAILED_FACTS = {
  providerEventId: "evt_scripted_refund_failed",
  eventType: "refund.failed",
  kind: "refund_failed",
  providerPaymentId: PAYMENT_ID,
  providerRefundId: REFUND_ID,
  amount: 120000,
  currency: "USD",
};

// A real Stripe event this application has no rule for, and deliberately so: `payment_intent.succeeded`
// carries its amount at `data.object.amount` where `checkout.session.completed` carries it at
// `data.object.amount_total`, so accepting it would mean a second place to read an amount from.
const UNRELATED_EVENT_TYPE = "payment_intent.succeeded";

// `Stripe-Signature` over `${t}.${rawBody}`, hex, keyed with the signing secret.
function stripeSignature(rawBody, timestamp, secret = WEBHOOK_SECRET) {
  return createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`, "utf8")
    .digest("hex");
}

function eventBody(event, session) {
  return JSON.stringify({
    id: event.providerEventId,
    object: "event",
    api_version: "2026-11-18.endive",
    created: event.created,
    type: event.eventType,
    livemode: false,
    data: { object: session },
    pending_webhooks: 1,
    request: { id: "req_scripted_one", idempotency_key: null },
  });
}

// Build one delivery. Every knob the Stripe-specific cases need is here, because the six categories the
// contract asks for are not the only things worth asserting about this scheme.
function stripeDelivery(options = {}) {
  const created = options.created ?? PINNED_NOW;
  const timestamp = Math.floor(created.getTime() / 1000);
  const eventType = options.eventType ?? COMPLETED_FACTS.eventType;
  const isRefund = eventType.startsWith("refund.");

  const dataObject =
    options.dataObject !== undefined
      ? options.dataObject
      : options.session === null
        ? null
        : isRefund
          ? {
              id: options.refundId ?? REFUND_ID,
              object: "refund",
              payment_intent: options.paymentId ?? PAYMENT_ID,
              amount:
                options.amount === undefined
                  ? COMPLETED_FACTS.amount
                  : options.amount,
              currency: options.wireCurrency ?? "usd",
              status:
                options.refundStatus ??
                (eventType === "refund.failed" ? "failed" : "succeeded"),
              metadata: {
                booking_id:
                  options.bookingId ?? "3f2b8c1e-6d4a-4f5b-9c2e-8a1d0e7f6b5c",
              },
            }
          : {
              id: options.sessionId ?? SESSION_ID,
              object: "checkout.session",
              payment_intent:
                options.paymentId ?? COMPLETED_FACTS.providerPaymentId,
              amount_total:
                options.amount === undefined
                  ? COMPLETED_FACTS.amount
                  : options.amount,
              currency: options.wireCurrency ?? "usd",
              status: options.sessionStatus ?? "complete",
              client_reference_id:
                options.bookingId ?? "3f2b8c1e-6d4a-4f5b-9c2e-8a1d0e7f6b5c",
              metadata: {
                booking_id:
                  options.bookingId ?? "3f2b8c1e-6d4a-4f5b-9c2e-8a1d0e7f6b5c",
              },
            };

  const rawBody =
    options.rawBody ??
    eventBody(
      {
        providerEventId:
          options.providerEventId ?? COMPLETED_FACTS.providerEventId,
        eventType,
        created: timestamp,
      },
      dataObject,
    );

  // The signature covers the bytes that were SENT; the bytes that ARRIVE are changed afterwards when a
  // tamper is asked for. The other order is not a tampered delivery at all but a correctly signed one,
  // and a fixture built that way makes the case that matters pass for the wrong reason.
  const signedBody = options.tamper
    ? rawBody.replace(
        /"amount(?:_total)?":\d+/,
        (matched) =>
          `${matched.slice(0, matched.indexOf(":") + 1)}${COMPLETED_FACTS.amount + 1}`,
      )
    : rawBody;

  if (options.tamper && signedBody === rawBody) {
    throw new Error("the tamper fixture did not change the body it signed");
  }

  const secret = options.secret ?? WEBHOOK_SECRET;
  const signatures = options.signatures ?? [
    stripeSignature(options.tamper ? rawBody : signedBody, timestamp, secret),
  ];

  const parts = [
    `t=${options.timestamp === undefined ? timestamp : options.timestamp}`,
  ];

  if (options.omitSignature !== true) {
    for (const value of signatures) {
      parts.push(`v1=${value}`);
    }

    for (const value of options.v0 ?? []) {
      parts.push(`v0=${value}`);
    }
  }

  return {
    rawBody: options.tamper ? signedBody : rawBody,
    signature: options.omitSignature === true ? undefined : parts.join(","),
    // Stripe sends no event-identifier header, so the body's own id is the normal source.
    eventIdHeader: options.eventIdHeader,
    receivedAt: options.receivedAt ?? new Date(created.getTime() + 1000),
    timestamp,
    rawSent: rawBody,
  };
}

function stripeDeliveries() {
  return {
    facts: COMPLETED_FACTS,
    refundFacts: REFUNDED_FACTS,
    refundFailedFacts: REFUND_FAILED_FACTS,
    unrelatedEventType: UNRELATED_EVENT_TYPE,
    valid: () => stripeDelivery(),
    refunded: () =>
      stripeDelivery({
        providerEventId: REFUNDED_FACTS.providerEventId,
        eventType: REFUNDED_FACTS.eventType,
        refundStatus: "succeeded",
      }),
    refundFailed: () =>
      stripeDelivery({
        providerEventId: REFUND_FAILED_FACTS.providerEventId,
        eventType: REFUND_FAILED_FACTS.eventType,
        refundStatus: "failed",
      }),
    tampered: () => stripeDelivery({ tamper: true }),
    unsigned: () => stripeDelivery({ omitSignature: true }),
    wrongSecret: () => stripeDelivery({ secret: `${WEBHOOK_SECRET}Rolled` }),
    // Six minutes apart, which is outside Stripe's 300-second tolerance and inside every other window
    // this feature uses — so the case is about the tolerance and not about a day passing.
    stale: () =>
      stripeDelivery({
        created: PINNED_NOW,
        receivedAt: new Date(PINNED_NOW.getTime() + 360_000),
      }),
    // Signed correctly over bytes that are not an event: verified, and then not the shape claimed.
    malformed: () =>
      stripeDelivery({ rawBody: JSON.stringify({ not: "an event" }) }),
    // An expired session carries no amount at all, which is the honest shape rather than a zero.
    noAmount: () =>
      stripeDelivery({
        providerEventId: "evt_scripted_expired",
        eventType: "checkout.session.expired",
        sessionStatus: "expired",
        amount: null,
        eventIdHeader: undefined,
      }),
    unknownOrder: () =>
      stripeDelivery({
        providerEventId: "evt_scripted_unknown",
        sessionId: "order_never_made",
      }),
    unrecognised: () =>
      stripeDelivery({
        providerEventId: "evt_scripted_unrecognised",
        eventType: UNRELATED_EVENT_TYPE,
      }),
    replayOf: () => stripeDelivery(),
  };
}

// Extracted for the same reason as its Razorpay counterpart: the order path injects a transport, and a
// second copy of Stripe's success shape would be a second opinion about what Stripe answers with.
function createStripeScript() {
  const scriptedRefundStatuses = [];
  let nextRefundCurrency = "usd";

  const script = createProviderScript({
    // Stripe's own success shape: a session id, a URL to send the customer to, and the amount and currency
    // it computed from the line items.
    echo(request) {
      const sent = readForm(request.body ?? "") ?? {};

      if (request.url.endsWith("/refunds")) {
        const refundId = `re_scripted_${Math.random().toString(36).slice(2, 10)}`;
        const status = scriptedRefundStatuses.shift() ?? "succeeded";
        const currency = nextRefundCurrency;

        return {
          status: 200,
          body: JSON.stringify({
            id: refundId,
            object: "refund",
            amount: Number(sent.amount),
            currency,
            payment_intent: sent.payment_intent,
            status,
            metadata: { booking_id: sent["metadata[booking_id]"] },
          }),
        };
      }

      const sessionId = `cs_test_scripted_${Math.random().toString(36).slice(2, 10)}`;

      return {
        status: 200,
        body: JSON.stringify({
          id: sessionId,
          object: "checkout.session",
          amount_total: Number(sent["line_items[0][price_data][unit_amount]"]),
          currency: sent["line_items[0][price_data][currency]"],
          status: "open",
          url: `https://checkout.stripe.com/c/pay/${sessionId}`,
          client_reference_id: sent.client_reference_id,
          expires_at: Number(sent.expires_at),
          metadata: { booking_id: sent["metadata[booking_id]"] },
        }),
      };
    },
    answers: {
      // Stripe's duplicate-shaped refusal is an idempotency key reused with different parameters. No key
      // is sent today, for the reason recorded in `stripe.ts`.
      duplicate: {
        status: 400,
        body: JSON.stringify({
          error: {
            type: "invalid_request_error",
            code: "idempotency_key_in_use",
            message:
              "Keys for idempotent requests can only be used with the same properties they were first used with.",
          },
        }),
      },
      refused: {
        status: 400,
        body: JSON.stringify({
          error: {
            type: "invalid_request_error",
            code: "parameter_invalid",
            message: "Invalid currency: usd is not supported for this account.",
          },
        }),
      },
      unavailable: {
        status: 500,
        body: JSON.stringify({
          error: {
            type: "api_error",
            message: "Something went wrong on our end",
          },
        }),
      },
    },
  });

  return {
    ...script,
    expectRefundCurrency(currency) {
      if (typeof currency === "string" && currency.trim().length > 0) {
        nextRefundCurrency = currency.trim().toLowerCase();
      }
    },
    refundWithStatus(status) {
      scriptedRefundStatuses.push(status === "settled" ? "succeeded" : status);
    },
  };
}

function createStripeImplementation(options = {}) {
  const script = createStripeScript();

  const provider = createStripeProvider(script.transport, {
    now: () => options.now ?? PINNED_NOW,
  });
  const orders = [];
  const refunds = [];

  return {
    key: "stripe",
    label: "StripeProvider on a scripted transport",
    provider: {
      ...provider,
      createOrder: (order) => {
        orders.push(order);

        return provider.createOrder(order);
      },
      createRefund: (refund) => {
        refunds.push(refund);
        script.expectRefundCurrency(refund.currency);

        return provider.createRefund(refund);
      },
    },
    deliveries: () => stripeDeliveries(),
    script: (shape) => script.script(shape),
    respond: (response) => script.respond(response),
    failWith: (failure) => script.failWith(failure),
    failRefundWith: (failure) => script.failWith(failure),
    refundWithStatus: (status) => script.refundWithStatus(status),
    ordersOf: () => orders,
    refundsOf: () => refunds,
    transportRequests: () => script.requests,
    unscriptable: { not_configured: "tests/stripe.test.cjs" },
    credentials: { SECRET_KEY, WEBHOOK_SECRET, APP_URL },
    pinnedNow: PINNED_NOW,
    headerName: STRIPE_SIGNATURE_HEADER,
    // The low-level builder, so a case can make a delivery the six categories do not cover.
    delivery: stripeDelivery,
    sign: stripeSignature,
  };
}

module.exports = {
  APP_URL,
  COMPLETED_FACTS,
  PAYMENT_ID,
  PINNED_NOW,
  REFUNDED_FACTS,
  REFUND_FAILED_FACTS,
  REFUND_ID,
  SECRET_KEY,
  SESSION_ID,
  UNRELATED_EVENT_TYPE,
  WEBHOOK_SECRET,
  createStripeImplementation,
  createStripeScript,
  eventBody,
  stripeDeliveries,
  stripeDelivery,
  stripeSignature,
};
