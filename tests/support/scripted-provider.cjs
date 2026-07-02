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

