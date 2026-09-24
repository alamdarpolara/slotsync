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

    const openResult =
      await provider.retrieveOrderRedirectUrl("cs_test_open_123");
    assert.deepEqual(openResult, {
      ok: true,
      redirectUrl: "https://checkout.stripe.com/c/pay/cs_test_open_123",
    });
    assert.equal(seenRequests[0].method, "GET");

    const doneResult =
      await provider.retrieveOrderRedirectUrl("cs_test_done_123");
    assert.deepEqual(doneResult, {
      ok: false,
      failure: {
        reason: "refused",
        message: "That Checkout Session is no longer open.",
      },
    });

    const malformedResult =
      await provider.retrieveOrderRedirectUrl("cs_test_bad_123");
    assert.equal(malformedResult.ok, false);
    assert.equal(malformedResult.failure.reason, "malformed");
  });

  it("resumes a live Stripe hold via resumeOrderRedirect and renders Resume payment on /book/hold/[id]", async () => {
    const now = new Date("2027-09-15T14:00:00.000Z");
    const hold = await addBooking({
      serviceId: usdService.id,
      startsAt: new Date("2027-09-16T14:00:00.000Z"),
      endsAt: new Date("2027-09-16T15:00:00.000Z"),
      status: "pending",
      holdExpiresAt: new Date(now.getTime() + 10 * 60_000),
      customer: {
        name: "Maya Lin",
        email: "maya@example.com",
        phone: "+12125550199",
      },
    });

    await db.insert(schema.payments).values({
      bookingId: hold.id,
      provider: "stripe",
      providerOrderId: "cs_test_live_hold",
      amount: 15000,
      currency: "USD",
      status: "created",
    });

    const resumed = await resumeOrderRedirect(hold.id, {
      now,
      transport: async () => ({
        kind: "responded",
        status: 200,
        body: JSON.stringify({
          id: "cs_test_live_hold",
          status: "open",
          url: "https://checkout.stripe.com/c/pay/cs_test_live_hold",
        }),
      }),
    });
    assert.deepEqual(resumed, {
      status: "redirect",
      redirectUrl: "https://checkout.stripe.com/c/pay/cs_test_live_hold",
    });

    // Expired hold refuses before calling transport.
    const expiredOutcome = await resumeOrderRedirect(hold.id, {
      now: new Date(now.getTime() + 15 * 60_000),
      transport: async () => {
        throw new Error("Should not call transport for expired hold");
      },
    });
    assert.deepEqual(expiredOutcome, {
      status: "refused",
      reason: "hold_ended",
    });

    // Render /book/hold/[id] while live -> shows Resume payment primary control and hides duplicate contact form.
    const futureHold = await addBooking({
      serviceId: usdService.id,
      startsAt: new Date(Date.now() + 86_400_000),
      endsAt: new Date(Date.now() + 90_000_000),
      status: "pending",
      holdExpiresAt: new Date(Date.now() + 600_000),
      customer: {
        name: "Maya Lin",
        email: "maya@example.com",
        phone: "+12125550199",
      },
    });
    await db.insert(schema.payments).values({
      bookingId: futureHold.id,
      provider: "stripe",
      providerOrderId: "cs_test_render_hold",
      amount: 15000,
      currency: "USD",
      status: "created",
    });

    const markup = await renderedMarkup({
      path: `/book/hold/${futureHold.id}`,
      render: () =>
        React.createElement(HoldPage, {
          params: Promise.resolve({ id: futureHold.id }),
          searchParams: Promise.resolve({}),
        }),
    });

    assert.ok(markup.includes(PAY_CONTROL.resume));
    assert.ok(markup.includes(PAY_CONTROL.resumeDescription));
    assert.ok(!markup.includes('name="customerEmail"'));
  });
});

describe("Bug 4 & Feature 4 — product landing page (/) and hold-and-pay copy", () => {
  it("renders a real dark-theme product landing page on / with Book an appointment CTA and zero dev style-guide scaffolding", async () => {
    const markup = await renderedMarkup({
      path: "/",
      render: () => React.createElement(HomePage),
    });

    assert.equal(tagsOf(markup, "h1").length, 1);
    assert.ok(markup.includes("Book an appointment"));
    assert.ok(markup.includes('href="/book"'));
    assert.ok(markup.includes('href="/dashboard"'));
    assert.ok(!markup.includes("Interface foundation"));
    assert.ok(!markup.includes("Colour tokens"));

    assert.match(holdLine(15), /15 minutes/);
    assert.match(holdLine(15), /payment page it leads to is where one is made/);
  });
});
