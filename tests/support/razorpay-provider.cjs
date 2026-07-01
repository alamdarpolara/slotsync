"use strict";

// `RazorpayProvider` on a scripted transport, plus the six categories of delivery its own verification
// has to accept and refuse, built in Razorpay's real wire shape.
//
// The credentials here are obviously fake and live in source on purpose: they protect nothing, and a test
// has to be able to reproduce a signature without reading an environment. They are assigned rather than
// defaulted so the suite behaves identically on a machine that does have Razorpay keys — a test that used
// the real ones would be a test that only passed for one operator.

const { createHmac } = require("node:crypto");

const {
  RAZORPAY_EVENT_ID_HEADER,
  RAZORPAY_SIGNATURE_HEADER,
  createRazorpayProvider,
} = require("@/services/payments/razorpay");
const { readJson } = require("@/services/payments/transport");

const { createProviderScript } = require("./provider-script.cjs");

const KEY_ID = "rzp_test_ScriptedKeyId";
const KEY_SECRET = "scripted_key_secret_not_a_credential";
const WEBHOOK_SECRET = "scripted_webhook_secret_not_a_credential";

// Assigned before anything reads `env`, which resolves the whole schema on first access and memoises it:
// a variable set afterwards is one the resolved object never had, and a case would then be testing
// whatever the machine happened to have rather than what this file says.
process.env.RAZORPAY_KEY_ID = KEY_ID;
process.env.RAZORPAY_KEY_SECRET = KEY_SECRET;
process.env.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;

const ORDER_ID = "order_contract_one";
const PAYMENT_ID = "pay_scripted_one";
const REFUND_ID = "rfnd_scripted_one";
const PINNED_NOW = new Date("2027-06-15T10:00:00.000Z");

// The facts a captured delivery carries, which are the four confirmation needs plus the event's own name.
const CAPTURED_FACTS = {
  providerEventId: "event_scripted_one",
  providerPaymentId: PAYMENT_ID,
  eventType: "payment.captured",
  kind: "captured",
  providerOrderId: ORDER_ID,
  amount: 120000,
  currency: "INR",
};

const REFUNDED_FACTS = {
  providerEventId: "event_scripted_refund_settled",
  eventType: "refund.processed",
  kind: "refunded",
  providerPaymentId: PAYMENT_ID,
  providerRefundId: REFUND_ID,
  amount: 120000,
  currency: "INR",
};

const REFUND_FAILED_FACTS = {
  providerEventId: "event_scripted_refund_failed",
  eventType: "refund.failed",
  kind: "refund_failed",
  providerPaymentId: PAYMENT_ID,
  providerRefundId: REFUND_ID,
  amount: 120000,
  currency: "INR",
};

// Razorpay sends an event type this application has no rule for, and `order.paid` is the honest choice:
// it means roughly what `payment.captured` means, and it is left unrecognised on purpose because its
// amount lives at `payload.order.entity` rather than `payload.payment.entity`. A fixture that invented an
// event name would not be proving the decision.
const UNRELATED_EVENT_TYPE = "order.paid";

function sign(rawBody, secret = WEBHOOK_SECRET) {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

// Razorpay's webhook body: the event name and its own timestamp at the top level, and the facts nested
// two levels down inside `payload.payment.entity`.
function deliveryBody(event, createdAt) {
  const isRefund =
    event.eventType === "refund.processed" ||
    event.eventType === "refund.failed" ||
    event.eventType === "refund.speed_changed";

  const body = {
    entity: "event",
    account_id: "acc_scripted_one",
    event: event.eventType,
    contains: isRefund ? ["payment", "refund"] : ["payment"],
    created_at: Math.floor(createdAt.getTime() / 1000),
  };

  if (event.providerEventId !== undefined && event.inBodyId !== false) {
    body.id = event.providerEventId;
  }

  if (event.entity !== null) {
    const paymentId = event.providerPaymentId ?? PAYMENT_ID;
    const paymentAmount = event.paymentAmount ?? event.amount;

    body.payload = {
      payment: {
        entity: {
          id: paymentId,
          entity: "payment",
          order_id: event.providerOrderId ?? ORDER_ID,
          amount: paymentAmount,
          currency: event.currency,
          status: event.eventType === "payment.failed" ? "failed" : "captured",
          captured: event.eventType !== "payment.failed",
          method: "upi",
        },
      },
      ...(isRefund
        ? {
            refund: {
              entity: {
                id: event.providerRefundId ?? REFUND_ID,
                entity: "refund",
                amount: event.amount,
                currency: event.currency,
                payment_id: paymentId,
                status:
                  event.eventType === "refund.failed" ? "failed" : "processed",
              },
            },
          }
        : {}),
    };
  }

  return JSON.stringify(body);
}

function razorpayDeliveries({ now = () => PINNED_NOW } = {}) {
  const build = (event, options = {}) => {
    const overrides = { ...CAPTURED_FACTS, ...event };
    const createdAt = options.createdAt ?? now();
    const sent = deliveryBody(overrides, createdAt);

    // A tampered delivery is one digit of the amount changed after signing, with the JSON left
    // well-formed: a tampered body and a malformed one are different refusals, and only this one proves
    // the signature is checked against the bytes rather than against whatever a parse made of them.
    const arriving =
      options.tamper === true
        ? sent.replace(
            `"amount":${overrides.amount}`,
            `"amount":${overrides.amount + 1}`,
          )
        : sent;

    if (options.tamper === true && arriving === sent) {
      throw new Error("the tamper fixture did not change the body it signed");
    }

    return {
      rawBody: arriving,
      signature:
        options.omitSignature === true ? undefined : sign(sent, options.secret),
      eventIdHeader:
        options.omitEventIdHeader === true
          ? undefined
          : overrides.providerEventId,
      receivedAt: options.receivedAt ?? new Date(createdAt.getTime() + 1000),
    };
  };

  return {
    facts: CAPTURED_FACTS,
    refundFacts: REFUNDED_FACTS,
    refundFailedFacts: REFUND_FAILED_FACTS,
    unrelatedEventType: UNRELATED_EVENT_TYPE,
    valid: () => build({}),
    refunded: () => build(REFUNDED_FACTS),
    refundFailed: () => build(REFUND_FAILED_FACTS),
    partialRefund: (refundAmount) =>
      build({
        ...REFUNDED_FACTS,
        providerEventId: "event_scripted_partial_refund",
        amount: refundAmount,
        paymentAmount: CAPTURED_FACTS.amount,
      }),
    speedChanged: () =>
      build({
        ...REFUNDED_FACTS,
        providerEventId: "event_scripted_speed_changed",
        eventType: "refund.speed_changed",
        kind: "unrecognised",
      }),
    tampered: () => build({}, { tamper: true }),
    unsigned: () => build({}, { omitSignature: true }),
    wrongSecret: () => build({}, { secret: `${WEBHOOK_SECRET}_rotated` }),
    // A day and an hour, which is outside Razorpay's day-wide event window and inside nothing else this
    // feature measures.
    stale: () =>
      build(
        {},
        {
          createdAt: new Date(now().getTime() - 25 * 60 * 60 * 1000),
          receivedAt: now(),
        },
      ),
    // Signed correctly over bytes that are not an event at all: the signature passes, and then the body
    // has no `created_at` and no payload, which is a different refusal from a bad signature.
    malformed: () => {
      const rawBody = JSON.stringify({ not: "an event" });

      return {
        rawBody,
        signature: sign(rawBody),
        eventIdHeader: "event_scripted_malformed",
        receivedAt: now(),
      };
    },
    // Verified, and carrying no payment entity, so no amount: an event about something other than a
    // payment. `refund.created` is a real one Razorpay sends.
    noAmount: () =>
      build(
        {
          providerEventId: "event_scripted_no_amount",
          eventType: "refund.created",
          kind: "unrecognised",
          entity: null,
        },
        { omitEventIdHeader: true },
      ),
    unknownOrder: () =>
      build({
        providerEventId: "event_scripted_unknown_order",
        providerOrderId: "order_never_made",
      }),
    unrecognised: () =>
      build(
        {
          providerEventId: "event_scripted_unrecognised",
          eventType: UNRELATED_EVENT_TYPE,
          kind: "unrecognised",
        },
        { omitEventIdHeader: true },
      ),
    replayOf: () => build({}),
  };
}

// An implementation record for the contract, and the extras `tests/razorpay.test.cjs` needs to assert the
// request that went out.
// The script both the contract and the order path run against: Razorpay's own success shape and its own
// two refusals. Extracted rather than copied, because a second echo is a second opinion about what
// Razorpay answers with, and the two would drift into proving different things.
function createRazorpayScript() {
  const scriptedRefundStatuses = [];

  const script = createProviderScript({
    // Razorpay's own success shape: `id`, `entity`, `amount`, `currency`, `status: "created"`.
    echo(request) {
      const sent = readJson(request.body ?? "") ?? {};
      const refundMatch = /\/payments\/([^/]+)\/refund$/.exec(request.url);

      if (refundMatch !== null) {
        const nextStatus = scriptedRefundStatuses.shift() ?? "processed";

        return {
          status: 200,
          body: JSON.stringify({
            id: `rfnd_scripted_${Math.random().toString(36).slice(2, 10)}`,
            entity: "refund",
            amount: sent.amount,
            currency: "INR",
            payment_id: decodeURIComponent(refundMatch[1]),
            notes: sent.notes ?? {},
            receipt: sent.receipt ?? null,
            acquirer_data: { arn: null },
            created_at: Math.floor(Date.now() / 1000),
            batch_id: null,
            status: nextStatus,
            speed_processed: "normal",
            speed_requested: "normal",
          }),
        };
      }

      return {
        status: 200,
        body: JSON.stringify({
          id: `order_scripted_${Math.random().toString(36).slice(2, 10)}`,
          entity: "order",
          amount: sent.amount,
          amount_paid: 0,
          amount_due: sent.amount,
          currency: sent.currency,
          offer_id: null,
          status: "created",
          attempts: 0,
          notes: sent.notes ?? [],
          created_at: Math.floor(Date.now() / 1000),
        }),
      };
    },
    answers: {
      // Razorpay gives the duplicate-receipt refusal no code of its own, so it is recognised by the
      // sentence in its own documentation.
      duplicate: {
        status: 400,
        body: JSON.stringify({
          error: {
            code: "BAD_REQUEST_ERROR",
            description:
              "An order with the same receipt value has already been created on this account",
            source: "business",
            step: "payment_initiation",
            reason: "input_validation_failed",
          },
        }),
      },
      refused: {
        status: 400,
        body: JSON.stringify({
          error: {
            code: "BAD_REQUEST_ERROR",
            description: "The amount must be at least INR 1.00",
            source: "business",
            step: "payment_initiation",
            reason: "input_validation_failed",
            field: "amount",
          },
        }),
      },
    },
  });

  return {
    ...script,
    refundWithStatus(status) {
      scriptedRefundStatuses.push(status === "settled" ? "processed" : status);
    },
  };
}

function createRazorpayImplementation() {
  const script = createRazorpayScript();

  const provider = createRazorpayProvider(script.transport, {
    now: () => PINNED_NOW,
  });
  const orders = [];
  const refunds = [];

  return {
    key: "razorpay",
    label: "RazorpayProvider on a scripted transport",
    // The provider itself, with the order requests recorded on the way in: the contract's no-PII case
    // reads what a caller handed over, and only the caller has that.
    provider: {
      ...provider,
      createOrder: (order) => {
        orders.push(order);

        return provider.createOrder(order);
      },
      createRefund: (refund) => {
        refunds.push(refund);

        return provider.createRefund(refund);
      },
    },
    deliveries: () => razorpayDeliveries(),
    script: (shape) => script.script(shape),
    respond: (response) => script.respond(response),
    failWith: (failure) => script.failWith(failure),
    failRefundWith: (failure) => script.failWith(failure),
    refundWithStatus: (status) => script.refundWithStatus(status),
    ordersOf: () => orders,
    refundsOf: () => refunds,
    transportRequests: () => script.requests,
    // Construction is where a missing credential is discovered, and a real provider throws there rather
    // than answering a typed refusal — so the contract cannot script this reason through a transport. The
    // behaviour is asserted in the file named here, and the contract fails if that file does not exist.
    unscriptable: { not_configured: "tests/razorpay.test.cjs" },
    credentials: { KEY_ID, KEY_SECRET, WEBHOOK_SECRET },
    headerNames: {
      signature: RAZORPAY_SIGNATURE_HEADER,
      eventId: RAZORPAY_EVENT_ID_HEADER,
    },
    sign,
  };
}

module.exports = {
  CAPTURED_FACTS,
  KEY_ID,
  KEY_SECRET,
  ORDER_ID,
  PAYMENT_ID,
  REFUNDED_FACTS,
  REFUND_FAILED_FACTS,
  REFUND_ID,
  UNRELATED_EVENT_TYPE,
  WEBHOOK_SECRET,
  createRazorpayImplementation,
  createRazorpayScript,
  razorpayDeliveries,
  sign,
};
