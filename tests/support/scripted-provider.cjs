"use strict";

// A provider built the way the two real ones are: it constructs a request with `jsonRequest`, hands it to
// an injected transport, and maps whatever comes back through `callProvider`. Nothing here reaches a
// network, because the transport is a script.
//
// This exists so the contract in `tests/provider-contract.test.cjs` can be run against a provider whose
// order path is HTTP-shaped without depending on either real provider's credentials. `FakeProvider`
// proves the interface, `razorpay.ts` and `stripe.ts` prove the two wire formats, and this one proves the
// transport underneath both.

const { createFakeProvider } = require("@/services/payments/fake");
const {
  callProvider,
  jsonRequest,
  readJson,
} = require("@/services/payments/transport");

const { providerDeliveries } = require("./provider-deliveries.cjs");
const {
  REASON_FOR_SHAPE,
  SHAPES,
  createProviderScript,
} = require("./provider-script.cjs");

const API_URL = "https://api.scripted-provider.example/v1/orders";
const REFUND_API_URL = "https://api.scripted-provider.example/v1/refunds";

// What the script answers when nothing is queued: a success built from the request it was handed, which
// is what a real provider does. The amount that comes back is the amount that went in, so a provider
// module answering with anything else is a defect the contract can see.
function echoedResponse(request) {
  const sent = readJson(request.body ?? "") ?? {};

  if (request.url === REFUND_API_URL) {
    const refundId = `rfnd_scripted_${Math.random().toString(36).slice(2, 10)}`;

    return {
      status: 200,
      body: JSON.stringify({
        id: refundId,
        payment_id: sent.payment_id,
        amount: sent.amount,
        currency: sent.currency,
        status: sent.__status ?? "settled",
      }),
    };
  }

  const orderId = `order_scripted_${Math.random().toString(36).slice(2, 10)}`;

  return {
    status: 200,
    body: JSON.stringify({
      id: orderId,
      amount: sent.amount,
      currency: sent.currency,
      // The scripted provider stands in for both routing branches, so which shape it answers with is
      // asked for rather than assumed.
      ...(sent.__redirect === "url"
        ? {
            checkout_url: `https://checkout.scripted-provider.example/pay/${orderId}`,
          }
        : {}),
    }),
  };
}

function createScriptedProvider(options = {}) {
  const name = options.name ?? "razorpay";
  // Verification is not the transport's business: both providers sign bytes already in hand and there is
  // nothing to wait for, so the scripted provider delegates it to the same in-memory signer the contract
  // already exercises. What is scripted here is the outbound call.
  const signer = createFakeProvider({ name, currencies: options.currencies });

  const script = createProviderScript({
    echo: echoedResponse,
    // Its own duplicate marker, because the shared default carries Razorpay's real one and this
    // provider's `isDuplicate` looks for a code of its own. A provider recognising another provider's
    // error vocabulary is exactly the leak the script exists to keep out.
    answers: {
      duplicate: {
        status: 400,
        body: JSON.stringify({
          error: {
            code: "ORDER_ALREADY_EXISTS",
            description: "An order with this receipt exists",
          },
        }),
      },
    },
  });
  const orders = [];
  const refunds = [];
  const scriptedRefundStatuses = [];

  // A credential this provider needs is not there. Reached before any call is made, which is why it is
  // not one of the transport's shapes: no request is built and no network is touched.
  let notConfigured = false;

  async function createOrder(order) {
    // Recorded whether or not it succeeded, because the call was made either way and a proof about how
    // many times a provider was asked is a proof about the requests, not the answers.
    orders.push(order);

    if (notConfigured) {
      return {
        ok: false,
        failure: {
          reason: "not_configured",
          message: "SCRIPTED_SECRET_KEY is not set",
        },
      };
    }

    const call = await callProvider(
      script.transport,
      jsonRequest({
        url: API_URL,
        headers: { authorization: "Basic c2NyaXB0ZWQ6c2NyaXB0ZWQ=" },
        value: {
          amount: order.amount,
          currency: order.currency.trim().toUpperCase(),
          receipt: order.bookingId,
          notes: { description: order.description },
          // Which shape to answer with, so one implementation can serve both routing branches.
          __redirect: options.redirectUrl === true ? "url" : "none",
        },
      }),
      {
        read(body) {
          const fields = readJson(body);

          if (fields === undefined) {
            return undefined;
          }

          const { id, amount, currency, checkout_url: checkoutUrl } = fields;

          if (typeof id !== "string" || id.length === 0) {
            return undefined;
          }

          if (typeof amount !== "number" || !Number.isInteger(amount)) {
            return undefined;
          }

          if (typeof currency !== "string") {
            return undefined;
          }

          return {
            providerOrderId: id,
            amount,
            currency: currency.toUpperCase(),
            redirectUrl: typeof checkoutUrl === "string" ? checkoutUrl : null,
          };
        },
        isDuplicate(_status, body) {
          return readJson(body)?.error?.code === "ORDER_ALREADY_EXISTS";
        },
        refusalMessage(status, body) {
          const description = readJson(body)?.error?.description;

          return typeof description === "string"
            ? description
            : `The provider refused the request (${status})`;
        },
      },
    );

    return call.ok
      ? { ok: true, order: call.value }
      : { ok: false, failure: call.failure };
  }

  async function createRefund(refund) {
    refunds.push(refund);

    if (notConfigured) {
      return {
        ok: false,
        failure: {
          reason: "not_configured",
          message: "SCRIPTED_SECRET_KEY is not set",
        },
      };
    }

    const expectedCurrency = refund.currency.trim().toUpperCase();
    const nextStatus = scriptedRefundStatuses.shift() ?? "settled";

    const call = await callProvider(
      script.transport,
      jsonRequest({
        url: REFUND_API_URL,
        headers: {
          authorization: "Basic c2NyaXB0ZWQ6c2NyaXB0ZWQ=",
          "idempotency-key": refund.idempotencyKey,
        },
        value: {
          payment_id: refund.providerPaymentId,
          amount: refund.amount,
          currency: expectedCurrency,
          notes: { booking_id: refund.bookingId },
          __status: nextStatus,
        },
      }),
      {
        read(body) {
          const fields = readJson(body);

          if (fields === undefined) {
            return undefined;
          }

          const { id, amount, currency, status } = fields;

          if (typeof id !== "string" || id.length === 0) {
            return undefined;
          }

          if (
            typeof amount !== "number" ||
            !Number.isInteger(amount) ||
            amount !== refund.amount
          ) {
            return undefined;
          }

          if (
            typeof currency !== "string" ||
            currency.trim().toUpperCase() !== expectedCurrency
          ) {
            return undefined;
          }

          if (status !== "settled" && status !== "pending") {
            return undefined;
          }

          return {
            providerRefundId: id,
            status,
            amount,
            currency: expectedCurrency,
          };
        },
        isDuplicate(_status, body) {
          const code = readJson(body)?.error?.code;

          return (
            code === "ORDER_ALREADY_EXISTS" || code === "REFUND_ALREADY_EXISTS"
          );
        },
        refusalMessage(status, body) {
          const description = readJson(body)?.error?.description;

          return typeof description === "string"
            ? description
            : `The provider refused the refund (${status})`;
        },
      },
    );

    return call.ok
      ? { ok: true, refund: call.value }
      : { ok: false, failure: call.failure };
  }

  return {
    label: `a provider on a scripted transport (${name})`,
    provider: {
      name,
      verifyDelivery: (delivery) => signer.verifyDelivery(delivery),
      createOrder,
      createRefund,
      supportsCurrency: (currency) => signer.supportsCurrency(currency),
      // Not part of the interface, and the reason a contract case can assert what a refused delivery left
      // behind.
      verified: signer.verified,
    },
    deliveries: () => providerDeliveries(signer),
    script: (shape) => script.script(shape),
    failWith: (failure) => {
      if (failure.reason === "not_configured") {
        notConfigured = true;

        return;
      }

      script.failWith(failure);
    },
    failRefundWith: (failure) => {
      if (failure.reason === "not_configured") {
        notConfigured = true;

        return;
      }

      script.failWith(failure);
    },
    refundWithStatus: (status) => {
      scriptedRefundStatuses.push(status);
    },
    // The order requests this provider was handed. Its own array and not the signer's: the signer
    // verifies deliveries and is never asked to create an order, so a provider that recorded its requests
    // there would record nothing at all — which is what the contract caught when this file was written.
    ordersOf: () => orders,
    refundsOf: () => refunds,
    // The requests the transport actually saw, so a proof can assert the seam was used and only the seam.
    transportRequests: () => script.requests,
    respond: (response) => script.respond(response),
    reject: (error) => script.reject(error),
  };
}

module.exports = {
  API_URL,
  REASON_FOR_SHAPE,
  REFUND_API_URL,
  SHAPES,
  createScriptedProvider,
};
