"use strict";

const assert = require("node:assert/strict");
const { after, before, beforeEach, describe, it } = require("node:test");

// Load render-markup first so request-scope installs AsyncLocalStorage baseline first.
const { renderedMarkup, tagsOf } = require("./support/render-markup.cjs");

require("./support/load-typescript.cjs").install();

// Sets deterministic fake Stripe test env variables without touching network.
require("./support/stripe-provider.cjs");

const {
  addBooking,
  addService,
  close,
  db,
  emptyEveryTable,
  resetRateLimits,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");
const React = require("react");

const { createStripeProvider } = require("@/services/payments/stripe");
const { resumeOrderRedirect } = require("@/services/payments/orders");
const HoldPage = require("@/app/book/hold/[id]/page").default;
const HomePage = require("@/app/page").default;
const { holdLine, PAY_CONTROL } = require("@/components/book/state-copy");

after(async () => {
  await emptyEveryTable();
  await close();
});

describe("Bug 3 — Stripe Hosted Checkout resumption without storing session URLs in PostgreSQL", () => {
  let usdService;

  before(async () => {
    await emptyEveryTable();
    await seedBusiness("America/New_York", 30);
    usdService = await addService({
      name: "Strategy Session",
      durationMinutes: 60,
      price: 15000,
      currency: "USD",
    });
  });

  beforeEach(async () => {
    await db.delete(schema.payments);
    await db.delete(schema.bookings);
    await resetRateLimits();
  });

  it("retrieves live open Stripe Checkout Session URLs via GET /v1/checkout/sessions/:id and ignores completed/expired sessions", async () => {
    const seenRequests = [];
    const provider = createStripeProvider(async (request) => {
      seenRequests.push(request);

      if (request.url.endsWith("/cs_test_open_123")) {
        return {
          kind: "responded",
          status: 200,
          body: JSON.stringify({
            id: "cs_test_open_123",
            status: "open",
            url: "https://checkout.stripe.com/c/pay/cs_test_open_123",
          }),
        };
      }

      if (request.url.endsWith("/cs_test_done_123")) {
        return {
          kind: "responded",
          status: 200,
          body: JSON.stringify({
            id: "cs_test_done_123",
            status: "complete",
            url: null,
          }),
        };
      }

      return {
        kind: "responded",
        status: 200,
        body: JSON.stringify({
          id: "cs_test_bad_123",
          status: "open",
          url: "http://insecure.example/pay",
        }),
      };
    });

