"use strict";

// Stripe Checkout Sessions, proved without touching Stripe.
//
// The contract in `tests/provider-contract.test.cjs` runs against `StripeProvider` on a scripted
// transport, so the fifteen cases there are also cases about this module. What is here is everything the
// contract cannot say: the exact bytes of a form-encoded request, the exact rules of `Stripe-Signature`,
// the fact that no browser-side Stripe exists anywhere in this repository, and that a variable supplied
// and unused stays unused.
//
// No case reaches a network and no case reads a credential from the machine: the three variables are
// assigned in `tests/support/stripe-provider.cjs` to values that are obviously fake, which also means
// nothing here can put a real test key from `.env` into an assertion message.

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { mkdtempSync, readFileSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const {
  readSource,
  repoRelative,
  sourcesInSrc,
  stripComments,
} = require("./support/sources.cjs");
const {
  APP_URL,
  PAYMENT_ID,
  PINNED_NOW,
  REFUND_ID,
  SECRET_KEY,
  SESSION_ID,
  UNRELATED_EVENT_TYPE,
  WEBHOOK_SECRET,
  createStripeImplementation,
  stripeDelivery,
  stripeSignature,
} = require("./support/stripe-provider.cjs");

const stripeModule = require("@/services/payments/stripe");
const { STRIPE_SIGNATURE_HEADER } = stripeModule;
const {
  STRIPE_API_BASE_URL,
  STRIPE_API_VERSION,
  STRIPE_SESSION_EXPIRY_SECONDS,
  STRIPE_SIGNATURE_TOLERANCE_SECONDS,
} = require("@/config/payments");
const { readForm, readJson } = require("@/services/payments/transport");
const { holdHref, paymentReturnHref } = require("@/lib/links");

const ROOT = join(__dirname, "..");
const PROVIDER_DIRECTORY = "src/services/payments/";
const CONFIG_FILE = "src/config/payments.ts";
const ENV_FILE = "src/config/env.ts";

const BOOKING_ID = "3f2b8c1e-6d4a-4f5b-9c2e-8a1d0e7f6b5c";
const REFUND_IDEMPOTENCY_KEY = "7d6c5b4a-3f2e-4d1c-8b0a-9f8e7d6c5b4a:1";

const ORDER = {
  bookingId: BOOKING_ID,
  amount: 120000,
  currency: "USD",
  description: "Haircut",
};

const REFUND = {
  bookingId: BOOKING_ID,
  providerPaymentId: PAYMENT_ID,
  amount: 120000,
  currency: "USD",
  idempotencyKey: REFUND_IDEMPOTENCY_KEY,
};

const fresh = () => createStripeImplementation();

const orderFor = async (implementation, overrides = {}) => {
  const result = await implementation.provider.createOrder({
    ...ORDER,
    ...overrides,
  });

  assert.equal(result.ok, true, JSON.stringify(result));

  return { result, request: implementation.transportRequests().at(-1) };
};

const refundFor = async (implementation, overrides = {}) => {
  const result = await implementation.provider.createRefund({
    ...REFUND,
    ...overrides,
  });

  assert.equal(result.ok, true, JSON.stringify(result));

  return { result, request: implementation.transportRequests().at(-1) };
};

// The seconds since the epoch of the pinned clock, which is what every `expires_at` assertion is measured
// against. Pinned rather than read from the wall clock, so a case asserts a number and not a range.
const PINNED_SECONDS = Math.floor(PINNED_NOW.getTime() / 1000);

describe("the request Stripe is sent", () => {
  it("is form-encoded, and is not JSON", async () => {
    const implementation = fresh();
    const { request } = await orderFor(implementation);

    assert.equal(request.method, "POST");
    assert.equal(request.url, `${STRIPE_API_BASE_URL}/checkout/sessions`);
    assert.equal(
      request.headers["content-type"],
      "application/x-www-form-urlencoded",
      "Stripe's API takes a form body, and a JSON one is refused rather than interpreted",
    );
    assert.equal(
      readJson(request.body),
      undefined,
      "the body is not JSON at all",
    );

    const fields = readForm(request.body);

    assert.equal(fields.mode, "payment");
    assert.equal(fields["line_items[0][quantity]"], "1");
    assert.equal(fields["line_items[0][price_data][unit_amount]"], "120000");
    assert.equal(
      fields["line_items[0][price_data][product_data][name]"],
      "Haircut",
      "the service's name is what the customer sees on Stripe's page",
    );
  });

  it("lowercases the currency while the row stays uppercase", async () => {
    // `services.currency` is char(3) and stores uppercase; Stripe wants lowercase. The fold happens here
    // and only here, so the ledger never sees a code in a case it was not written in.
    for (const stored of ["USD", "usd", " USD ", "eur", "JPY"]) {
      const implementation = fresh();
      const { request, result } = await orderFor(implementation, {
        currency: stored,
      });
      const fields = readForm(request.body);
      const expected = stored.trim().toUpperCase();

