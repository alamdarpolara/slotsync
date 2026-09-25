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

      assert.equal(
        fields["line_items[0][price_data][currency]"],
        expected.toLowerCase(),
        stored,
      );
      assert.equal(result.order.currency, expected, stored);
    }
  });

  it("carries the booking id in the two places Stripe keeps it, and nothing else", async () => {
    const implementation = fresh();
    const { request } = await orderFor(implementation);
    const fields = readForm(request.body);

    assert.equal(fields.client_reference_id, BOOKING_ID);

    const metadata = Object.keys(fields).filter((name) =>
      name.startsWith("metadata["),
    );

    assert.deepEqual(
      metadata,
      ["metadata[booking_id]"],
      "one key, because metadata is sent to Stripe and read back by whoever looks at the dashboard",
    );
    assert.equal(fields["metadata[booking_id]"], BOOKING_ID);

    // The whole field set, so a field added later is a failing case and a question rather than a quiet
    // change to what this application tells Stripe about a customer.
    assert.deepEqual(Object.keys(fields).sort(), [
      "cancel_url",
      "client_reference_id",
      "expires_at",
      "line_items[0][price_data][currency]",
      "line_items[0][price_data][product_data][name]",
      "line_items[0][price_data][unit_amount]",
      "line_items[0][quantity]",
      "metadata[booking_id]",
      "mode",
      "success_url",
    ]);
  });

  it("expires the session at the thirty-minute floor above a pinned instant", async () => {
    const implementation = fresh();
    const { request } = await orderFor(implementation);
    const fields = readForm(request.body);

    assert.equal(STRIPE_SESSION_EXPIRY_SECONDS, 1_800);
    assert.equal(Number(fields.expires_at), PINNED_SECONDS + 1_800);
    assert.equal(
      Number(fields.expires_at) - PINNED_SECONDS,
      1_800,
      "the floor Stripe accepts, because the default of twenty-four hours would leave an abandoned session open all day",
    );
    // And the consequence, stated rather than discovered later: the hold is ten minutes and this window is
    // thirty, so a session outlives the hold it was created for.
    assert.ok(STRIPE_SESSION_EXPIRY_SECONDS > 600);
  });

  it("pins the API version and sends both URLs as absolute addresses", async () => {
    const implementation = fresh();
    const { request } = await orderFor(implementation);
    const fields = readForm(request.body);

    // A date and a release name, which is the shape Stripe versions have had since the 2024-09-30 change.
    // Asserting the shape means a placeholder cannot be committed in place of a version.
    assert.match(STRIPE_API_VERSION, /^\d{4}-\d{2}-\d{2}\.[a-z]+$/);
    assert.equal(request.headers["stripe-version"], STRIPE_API_VERSION);

    assert.equal(
      fields.success_url,
      `${APP_URL}${paymentReturnHref(BOOKING_ID)}`,
    );
    assert.equal(fields.cancel_url, `${APP_URL}${holdHref(BOOKING_ID)}`);

    for (const url of [fields.success_url, fields.cancel_url]) {
      const parsed = new URL(url);

      assert.equal(parsed.protocol, "https:", url);
      assert.equal(parsed.hostname, "scripted.slotsync.example", url);
    }

    // The return page is addressed by a path segment and carries no session id, so nothing Stripe appends
    // to a redirect can change what the page says.
    assert.ok(!fields.success_url.includes("?"), fields.success_url);
    assert.ok(!fields.success_url.includes("session_id"), fields.success_url);
  });

  it("carries the secret key as HTTP Basic with an empty password, and nowhere else", async () => {
    const implementation = fresh();
    const { request } = await orderFor(implementation);

    const header = request.headers.authorization;

    assert.ok(header.startsWith("Basic "));
    assert.equal(
      Buffer.from(header.slice("Basic ".length), "base64").toString("utf8"),
      `${SECRET_KEY}:`,
      "the key as the username and an empty password, which is what Stripe's own curl examples send",
    );
    assert.ok(!request.url.includes(SECRET_KEY));
    assert.ok(!request.body.includes(SECRET_KEY));

    for (const [name, value] of Object.entries(request.headers)) {
      if (name !== "authorization") {
        assert.ok(
          !value.includes(SECRET_KEY),
          `${name} carries the secret key`,
        );
      }
    }
  });

  it("carries no email address, no phone number and no customer name", async () => {
    const implementation = fresh();
    const { request } = await orderFor(implementation);

    const wire = JSON.stringify({
      method: request.method,
      url: request.url,
      headers: request.headers,
      body: request.body,
    });

    assert.ok(
      !/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(wire),
      "an email shape",
    );

    // A phone number is not "any long run of digits", and this wire carries three that are not one:
    // `expires_at` is a ten-digit Unix timestamp, `stripe-version` is a date, and the booking identifier
    // is a UUID with hyphens in it. Each is removed by a pattern strict enough that it could not remove a
    // phone number, and each removal is then asserted to have happened, so the list cannot rot into
    // redacting nothing — or into redacting the very thing the scan is looking for.
    const withoutSafeRuns = wire
      .replace(/expires_at=\d{10}/g, "expires_at=REDACTED")
      .replace(/\d{4}-\d{2}-\d{2}\.[a-z]+/g, "VERSION")
      .replace(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
        "UUID",
      );

    assert.ok(withoutSafeRuns.includes("expires_at=REDACTED"), "the timestamp");
    assert.ok(withoutSafeRuns.includes("VERSION"), "the API version date");
    assert.ok(withoutSafeRuns.includes("UUID"), "the booking identifier");
    assert.ok(
      !/\+?\d[\d\s\-().]{7,}\d/.test(withoutSafeRuns),
      `a phone shape, in what is left: ${withoutSafeRuns}`,
    );
    // And the scan is not vacuous: over a wire that does carry a phone number it fails. A customer's number
    // is in `bookings`, it is not sent to Stripe, and Stripe's own hosted page collects what it needs.
    for (const planted of ["%2B919876543210", "+15551234567", "02071234567"]) {
      assert.ok(
        /\+?\d[\d\s\-().]{7,}\d/.test(
          `${withoutSafeRuns}&customer[phone]=${planted}`,
        ),
        `the phone scan catches ${planted}`,
      );
    }

    for (const needle of [
      "customerName",
      "customerEmail",
      "customerPhone",
      "customer_name",
      "customer[email]",
      "customer_email",
    ]) {
      assert.ok(!wire.includes(needle), needle);
    }
    // Stripe's hosted page collects an email address from the customer directly. What this application
    // sends is a service name and a booking identifier, and the distinction is the one the README has to
    // get right: "no PII to a provider" cannot mean the provider holds none.
    assert.equal(
      readForm(request.body)["line_items[0][price_data][product_data][name]"],
      "Haircut",
    );
  });
});

describe("the answer Stripe gives", () => {
  it("is read as a session id and a URL to send the customer to", async () => {
    const implementation = fresh();
    const { result } = await orderFor(implementation);

    assert.ok(result.order.providerOrderId.startsWith("cs_test_"));
    assert.equal(result.order.amount, ORDER.amount);
    assert.equal(result.order.currency, "USD");
    assert.equal(
      result.order.redirectUrl,
      `https://checkout.stripe.com/c/pay/${result.order.providerOrderId}`,
    );
    assert.equal(new URL(result.order.redirectUrl).protocol, "https:");
  });

  it("refuses a session that cannot be paid, or that disagrees with the request", async () => {
    for (const [label, fields] of [
      [
        "no URL, which Stripe omits once a session is complete or expired",
        { url: null },
      ],
      ["a session that is not open", { status: "expired" }],
      [
        "an amount that is not the amount asked for",
        { amount_total: ORDER.amount + 1 },
      ],
      ["a currency that is not the currency sent", { currency: "eur" }],
      ["no session identifier at all", { id: undefined }],
    ]) {
      const implementation = fresh();

      implementation.respond({
        status: 200,
        body: JSON.stringify({
          id: SESSION_ID,
          object: "checkout.session",
          amount_total: ORDER.amount,
          currency: "usd",
          status: "open",
          url: `https://checkout.stripe.com/c/pay/${SESSION_ID}`,
          ...fields,
        }),
      });

      const result = await implementation.provider.createOrder(ORDER);

      assert.equal(result.ok, false, label);
      assert.equal(
        result.failure.reason,
        "malformed",
        `${label}: the body was the JSON claimed and still not the answer asked for`,
      );
    }
  });

  it("reads an idempotency refusal as a duplicate, and knows Stripe makes no other one", async () => {
    const implementation = fresh();

    assert.equal(implementation.script("duplicate"), "duplicate");

    const result = await implementation.provider.createOrder(ORDER);

    assert.equal(result.ok, false);
    assert.equal(result.failure.reason, "duplicate");

    // The honest half of that: Stripe does not refuse a second session for one `client_reference_id`, it
    // creates both, so nothing on the provider side stops a retry from opening two sessions. What stops it
    // is `payments_booking_live_unique`, and a case in the schema suite asserts that index exists.
    const second = fresh();
    const { request } = await orderFor(second);

    assert.equal(readForm(request.body).client_reference_id, BOOKING_ID);
  });

  it("answers a refusal with Stripe's own sentence about the request", async () => {
    const implementation = fresh();

    implementation.script("refused");

    const result = await implementation.provider.createOrder(ORDER);

    assert.equal(result.ok, false);
    assert.equal(result.failure.reason, "refused");
    assert.equal(
      result.failure.message,
      "Invalid currency: usd is not supported for this account.",
    );
    assert.ok(!result.failure.message.includes("@"));
  });
});

describe("the refund request Stripe is sent", () => {
  it("is form-encoded with payment_intent, amount, metadata[booking_id], Stripe-Version, and Idempotency-Key", async () => {
    const implementation = fresh();
    const { request } = await refundFor(implementation);

    assert.equal(request.method, "POST");
    assert.equal(request.url, `${STRIPE_API_BASE_URL}/refunds`);
    assert.equal(
      request.headers["content-type"],
      "application/x-www-form-urlencoded",
    );
    assert.equal(request.headers["stripe-version"], STRIPE_API_VERSION);
    assert.equal(request.headers["idempotency-key"], REFUND_IDEMPOTENCY_KEY);
    assert.equal(
      Buffer.from(
        request.headers.authorization.slice("Basic ".length),
        "base64",
      ).toString("utf8"),
      `${SECRET_KEY}:`,
    );

    assert.equal(readJson(request.body), undefined);

    const fields = readForm(request.body);

    assert.deepEqual(Object.keys(fields).sort(), [
      "amount",
      "metadata[booking_id]",
      "payment_intent",
    ]);
    assert.equal(fields.payment_intent, PAYMENT_ID);
    assert.equal(fields.amount, "120000");
    assert.equal(fields["metadata[booking_id]"], BOOKING_ID);
    assert.equal(fields.reason, undefined);

    const wire = JSON.stringify({
      method: request.method,
      url: request.url,
      headers: request.headers,
      body: request.body,
    });
    const withoutSafeRuns = wire
      .replace(/\d{4}-\d{2}-\d{2}\.[a-z]+/g, "VERSION")
      .replace(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
        "UUID",
      );

    assert.ok(!/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(wire));
    assert.ok(!/\+?\d[\d\s\-().]{7,}\d/.test(withoutSafeRuns));
    assert.ok(!request.url.includes(SECRET_KEY));
    assert.ok(!request.body.includes(SECRET_KEY));
    for (const needle of [
      "customerName",
      "customerEmail",
      "customerPhone",
      "customer_name",
      "customer[email]",
      "customer_email",
    ]) {
      assert.ok(!wire.includes(needle), needle);
    }

    const blankImplementation = fresh();
    const refused = await blankImplementation.provider.createRefund({
      ...REFUND,
      providerPaymentId: "   ",
    });

    assert.equal(refused.ok, false);
    assert.equal(refused.failure.reason, "refused");
    assert.equal(blankImplementation.transportRequests().length, 0);
  });
});

describe("the refund answer Stripe gives", () => {
  it("maps succeeded to settled, pending and requires_action to pending, and failed or canceled to refused", async () => {
    const settledImpl = fresh();
    const { result: settled } = await refundFor(settledImpl, {
      currency: " eur ",
    });

    assert.ok(settled.refund.providerRefundId.startsWith("re_"));
    assert.equal(settled.refund.status, "settled");
    assert.equal(settled.refund.amount, REFUND.amount);
    assert.equal(settled.refund.currency, "EUR");

    for (const wireStatus of ["pending", "requires_action"]) {
      const pendingImpl = fresh();

      pendingImpl.refundWithStatus(wireStatus);
      const { result: pending } = await refundFor(pendingImpl);

      assert.equal(pending.refund.status, "pending", wireStatus);
    }

    for (const wireStatus of ["failed", "canceled"]) {
      const failedImpl = fresh();

      failedImpl.respond({
        status: 200,
        body: JSON.stringify({
          id: "re_failed_sync",
          object: "refund",
          amount: REFUND.amount,
          currency: "usd",
          payment_intent: PAYMENT_ID,
          status: wireStatus,
        }),
      });

      const failed = await failedImpl.provider.createRefund(REFUND);

      assert.equal(failed.ok, false, wireStatus);
      assert.equal(failed.failure.reason, "refused", wireStatus);
    }
  });

  it("refuses malformed refund answers when object, payment_intent, amount, currency or status disagrees", async () => {
    for (const [label, fields] of [
      ["wrong object", { object: "charge" }],
      ["different payment_intent", { payment_intent: "pi_other" }],
      ["different amount", { amount: REFUND.amount + 1 }],
      ["different currency", { currency: "eur" }],
      ["unknown status", { status: "open" }],
    ]) {
      const implementation = fresh();

      implementation.respond({
        status: 200,
        body: JSON.stringify({
          id: "re_bad",
          object: "refund",
          amount: REFUND.amount,
          currency: "usd",
          payment_intent: PAYMENT_ID,
          status: "succeeded",
          ...fields,
        }),
      });

      const result = await implementation.provider.createRefund(REFUND);

      assert.equal(result.ok, false, label);
      assert.equal(result.failure.reason, "malformed", label);
    }
  });

  it("maps charge_already_refunded and idempotency errors to duplicate, and other 400s to refused", async () => {
    for (const code of ["charge_already_refunded", "idempotency_key_in_use"]) {
      const implementation = fresh();

      implementation.respond({
        status: 400,
        body: JSON.stringify({
          error: {
            type: "invalid_request_error",
            code,
            message: "Charge has already been refunded.",
          },
        }),
      });

      const result = await implementation.provider.createRefund(REFUND);

      assert.equal(result.ok, false, code);
      assert.equal(result.failure.reason, "duplicate", code);
    }

    const disputedImpl = fresh();

    disputedImpl.respond({
      status: 400,
      body: JSON.stringify({
        error: {
          type: "invalid_request_error",
          code: "charge_disputed",
          message: "Charge has been disputed and cannot be refunded.",
        },
      }),
    });

    const disputed = await disputedImpl.provider.createRefund(REFUND);

    assert.equal(disputed.ok, false);
    assert.equal(disputed.failure.reason, "refused");
    assert.equal(
      disputed.failure.message,
      "Charge has been disputed and cannot be refunded.",
    );
  });
});

describe("Stripe-Signature", () => {
  it("verifies over the timestamp, a full stop and the raw body", () => {
    const implementation = fresh();
    const fixture = implementation.deliveries();
    const valid = fixture.valid();

    const result = implementation.provider.verifyDelivery(valid);

    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.event.providerEventId, fixture.facts.providerEventId);
    assert.equal(result.event.providerOrderId, SESSION_ID);
    assert.equal(result.event.amount, 120000);
    assert.equal(result.event.currency, "USD");
    assert.equal(result.event.eventType, "checkout.session.completed");
    assert.equal(result.event.kind, "captured");

    // Recomputed here rather than trusted from the fixture, so the case is about the scheme and not about
    // two copies of the same helper agreeing.
    const timestamp = Number(valid.signature.split(",")[0].slice(2));
    const expected = stripeSignature(valid.rawBody, timestamp, WEBHOOK_SECRET);

    assert.ok(valid.signature.includes(`v1=${expected}`));
  });

  it("accepts any one of several v1 values, because a rolled secret sends two for a day", () => {
    const implementation = fresh();
    const timestamp = PINNED_SECONDS;
    const body = JSON.stringify({
      id: "evt_rotation",
      type: "checkout.session.completed",
      data: { object: { id: SESSION_ID, amount_total: 1, currency: "usd" } },
    });
    const good = stripeSignature(body, timestamp, WEBHOOK_SECRET);
    const fromOldSecret = stripeSignature(
      body,
      timestamp,
      "whsec_TheSecretBeingRolledOut",
    );

    // The valid one second, which is the case the prompt names: a verifier that read only the first `v1`
    // would drop every delivery for the twenty-four hours a rotation takes.
    const secondValid = implementation.provider.verifyDelivery({
      rawBody: body,
      signature: `t=${timestamp},v1=${fromOldSecret},v1=${good}`,
      eventIdHeader: undefined,
      receivedAt: new Date(timestamp * 1000 + 1000),
    });

    assert.equal(secondValid.ok, true, JSON.stringify(secondValid));
    assert.equal(secondValid.event.providerEventId, "evt_rotation");

    // And the valid one first, so the case is not really about position.
    const firstValid = implementation.provider.verifyDelivery({
      rawBody: body,
      signature: `t=${timestamp},v1=${good},v1=${fromOldSecret}`,
      eventIdHeader: undefined,
      receivedAt: new Date(timestamp * 1000 + 1000),
    });

    assert.equal(firstValid.ok, true, JSON.stringify(firstValid));

    // Neither valid: refused, and not because of the count.
    const neither = implementation.provider.verifyDelivery({
      rawBody: body,
      signature: `t=${timestamp},v1=${fromOldSecret},v1=${fromOldSecret}`,
      eventIdHeader: undefined,
      receivedAt: new Date(timestamp * 1000 + 1000),
    });

    assert.equal(neither.ok, false);
    assert.equal(neither.reason, "signature");
  });

  it("ignores v0 entirely", () => {
    const implementation = fresh();
    const timestamp = PINNED_SECONDS;
    const body = JSON.stringify({
      id: "evt_v0",
      type: "checkout.session.completed",
      data: { object: { id: SESSION_ID, amount_total: 1, currency: "usd" } },
    });
    const good = stripeSignature(body, timestamp, WEBHOOK_SECRET);

    // A `v0` beside a valid `v1` changes nothing.
    const beside = implementation.provider.verifyDelivery({
      rawBody: body,
      signature: `t=${timestamp},v1=${good},v0=deadbeef`,
      eventIdHeader: undefined,
      receivedAt: new Date(timestamp * 1000 + 1000),
    });

    assert.equal(beside.ok, true, JSON.stringify(beside));

    // And a `v0` on its own is not a fallback. Accepting it would mean a signature this application
    // cannot otherwise verify becomes one it does.
    const alone = implementation.provider.verifyDelivery({
      rawBody: body,
      signature: `t=${timestamp},v0=${good}`,
      eventIdHeader: undefined,
      receivedAt: new Date(timestamp * 1000 + 1000),
    });

    assert.equal(alone.ok, false);
    assert.equal(alone.reason, "signature");
  });

  it("refuses a header whose timestamp was moved without re-signing", () => {
    const implementation = fresh();

    // The timestamp is inside the signed payload, so moving it in the header invalidates the signature.
    // That is the whole reason a replayed body cannot be given a fresh delivery time.
    const moved = stripeDelivery({ timestamp: PINNED_SECONDS + 60 });

    const result = implementation.provider.verifyDelivery(moved);

    assert.equal(result.ok, false);
    assert.equal(result.reason, "signature");
  });

  it("refuses a header it cannot verify, rather than one it can", () => {
    const implementation = fresh();
    const body = JSON.stringify({
      id: "evt_header",
      type: "checkout.session.completed",
      data: { object: { id: SESSION_ID } },
    });

    for (const [label, signature] of [
      ["no timestamp", `v1=${stripeSignature(body, PINNED_SECONDS)}`],
      ["no v1 at all", `t=${PINNED_SECONDS}`],
      ["a timestamp that is not a number", `t=not-a-number,v1=deadbeef`],
      ["an empty header", ""],
      ["junk with no equals sign", "junk"],
    ]) {
      const result = implementation.provider.verifyDelivery({
        rawBody: body,
        signature,
        eventIdHeader: undefined,
        receivedAt: new Date(PINNED_SECONDS * 1000),
      });

      assert.equal(result.ok, false, label);
      assert.equal(
        result.reason,
        "signature",
        `${label}: an unverifiable header is a signature failure, and "malformed" is reserved for a body that is not what it claimed to be`,
      );
    }
  });

  it("holds the tolerance at three hundred seconds, in both directions", () => {
    const implementation = fresh();

    assert.equal(STRIPE_SIGNATURE_TOLERANCE_SECONDS, 300);

    const at = (offsetSeconds) =>
      implementation.provider.verifyDelivery(
        stripeDelivery({
          created: PINNED_NOW,
          receivedAt: new Date(PINNED_NOW.getTime() + offsetSeconds * 1000),
        }),
      );

    assert.equal(at(299).ok, true);
    assert.equal(at(300).ok, true, "the boundary itself is inside the window");
    assert.equal(at(301).ok, false);
    assert.equal(at(301).reason, "stale");
    // Absolute, because a timestamp in the future is not a delivery that arrived early — it is one that
    // was not stamped by a clock this application can trust.
    assert.equal(at(-301).ok, false);
    assert.equal(at(-301).reason, "stale");
    assert.equal(at(-299).ok, true);
  });

  it("checks the signature before it looks at the age", () => {
    const implementation = fresh();

    // A captured delivery replayed a year later by somebody without the secret is refused for the wrong
    // signature and not for its age, so the answer leaks nothing about the window and nothing was parsed.
    const forged = stripeDelivery({
      created: new Date(PINNED_NOW.getTime() - 365 * 86_400_000),
      secret: "whsec_NotTheSigningSecret",
    });

    const result = implementation.provider.verifyDelivery(forged);

    assert.equal(result.ok, false);
    assert.equal(result.reason, "signature");
  });
});

describe("the events Stripe sends", () => {
  it("translates the three it has a rule for", () => {
    const implementation = fresh();

    const kinds = {
      "checkout.session.completed": "captured",
      "checkout.session.expired": "expired",
      "checkout.session.async_payment_failed": "failed",
    };

    for (const [eventType, kind] of Object.entries(kinds)) {
      const result = implementation.provider.verifyDelivery(
        stripeDelivery({ eventType, providerEventId: `evt_${kind}` }),
      );

      assert.equal(result.ok, true, eventType);
      assert.equal(result.event.kind, kind, eventType);
      assert.equal(result.event.eventType, eventType);
    }
  });

  it("answers an event it has no rule for as unrecognised, and says which", () => {
    const implementation = fresh();

    const result = implementation.provider.verifyDelivery(
      stripeDelivery({
        eventType: UNRELATED_EVENT_TYPE,
        providerEventId: "evt_payment_intent",
      }),
    );

    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.event.kind, "unrecognised");
    assert.equal(result.event.eventType, "payment_intent.succeeded");
    // Acknowledged and recorded and acted on by nothing, which is safer than a guess — and the reason it
    // is not translated is that its amount lives at data.object.amount where a session's lives at
    // data.object.amount_total.
    assert.equal(UNRELATED_EVENT_TYPE, "payment_intent.succeeded");
  });

  it("reads the amount from the session, and an expired one has none", () => {
    const implementation = fresh();
    const fixture = implementation.deliveries();

    const expired = implementation.provider.verifyDelivery(fixture.noAmount());

    assert.equal(expired.ok, true, JSON.stringify(expired));
    assert.equal(expired.event.kind, "expired");
    assert.equal(
      expired.event.amount,
      undefined,
      "an expired session carries no amount, and undefined is not zero — only one of the two can be compared with a stored row",
    );
  });

  it("folds the currency from Stripe's lowercase to the stored uppercase", () => {
    const implementation = fresh();

    const result = implementation.provider.verifyDelivery(
      stripeDelivery({ wireCurrency: "eur" }),
    );

    assert.equal(result.ok, true);
    assert.equal(result.event.currency, "EUR");
    assert.equal(
      result.event.currency,
      result.event.currency.toUpperCase(),
      "a comparison with payments.currency is between two shapes that agree",
    );
  });

  it("translates terminal refund.* deliveries and leaves pending or charge.refunded unrecognised", () => {
    const implementation = fresh();

    for (const eventType of ["refund.created", "refund.updated"]) {
      const settled = implementation.provider.verifyDelivery(
        stripeDelivery({
          eventType,
          providerEventId: `evt_${eventType}_succeeded`,
          refundStatus: "succeeded",
          wireCurrency: "eur",
        }),
      );

      assert.equal(settled.ok, true, eventType);
      assert.equal(settled.event.kind, "refunded", eventType);
      assert.equal(settled.event.providerRefundId, REFUND_ID);
      assert.equal(settled.event.providerPaymentId, PAYMENT_ID);
      assert.equal(settled.event.providerOrderId, undefined);
      assert.equal(settled.event.amount, 120000);
      assert.equal(settled.event.currency, "EUR");
    }

    for (const [eventType, refundStatus] of [
      ["refund.failed", "failed"],
      ["refund.updated", "failed"],
      ["refund.updated", "canceled"],
    ]) {
      const failed = implementation.provider.verifyDelivery(
        stripeDelivery({
          eventType,
          providerEventId: `evt_${eventType}_${refundStatus}`,
          refundStatus,
        }),
      );

      assert.equal(failed.ok, true, `${eventType}:${refundStatus}`);
      assert.equal(failed.event.kind, "refund_failed");
      assert.equal(failed.event.providerRefundId, REFUND_ID);
      assert.equal(failed.event.providerPaymentId, PAYMENT_ID);
      assert.equal(failed.event.providerOrderId, undefined);
      assert.equal(failed.event.amount, 120000);
      assert.equal(failed.event.currency, "USD");
    }

    for (const [eventType, refundStatus] of [
      ["refund.created", "pending"],
      ["refund.created", "requires_action"],
      ["refund.updated", "pending"],
      ["refund.updated", "requires_action"],
    ]) {
      const nonTerminal = implementation.provider.verifyDelivery(
        stripeDelivery({
          eventType,
          providerEventId: `evt_${eventType}_${refundStatus}`,
          refundStatus,
        }),
      );

      assert.equal(nonTerminal.ok, true, `${eventType}:${refundStatus}`);
      assert.equal(nonTerminal.event.kind, "unrecognised");
      assert.equal(nonTerminal.event.providerRefundId, undefined);
      assert.equal(nonTerminal.event.providerPaymentId, undefined);
      assert.equal(nonTerminal.event.amount, undefined);
    }

    const chargeRefunded = implementation.provider.verifyDelivery(
      stripeDelivery({
        eventType: "charge.refunded",
        providerEventId: "evt_charge_refunded",
        dataObject: {
          id: "ch_scripted_one",
          object: "charge",
          payment_intent: PAYMENT_ID,
          amount_refunded: 120000,
          currency: "usd",
        },
      }),
    );

    assert.equal(chargeRefunded.ok, true);
    assert.equal(chargeRefunded.event.kind, "unrecognised");
    assert.equal(chargeRefunded.event.providerRefundId, undefined);
    assert.equal(chargeRefunded.event.providerOrderId, undefined);
  });
});

describe("construction", () => {
  const EMPTY_ENV = join(
    mkdtempSync(join(tmpdir(), "stripe-lazy-")),
    "empty.env",
  );

  writeFileSync(EMPTY_ENV, "");

  const PROBE = `
require("./tests/support/load-typescript.cjs").install();
const result = { imported: false, exports: [], constructed: false, name: "", message: "" };
try {
  const module_ = require("@/services/payments/stripe");
  result.imported = true;
  result.exports = Object.keys(module_).sort();
  try {
    module_.createStripeProvider(async () => ({ status: 200, body: "{}" }));
    result.constructed = true;
  } catch (error) {
    result.name = error instanceof Error ? error.name : String(error);
    result.message = error instanceof Error ? error.message : String(error);
  }
} catch (error) {
  result.importError = error instanceof Error ? error.message : String(error);
}
process.stdout.write(JSON.stringify(result));
`;

  const STRIPE_VARIABLES = [
    "STRIPE_SECRET_KEY",
    "STRIPE_WEBHOOK_SECRET",
    "APP_URL",
  ];

  // The suite's own environment minus the three, plus whatever a case supplies. NODE_OPTIONS goes too, so
  // nothing injected from outside can hand the child a variable this file is claiming is absent — and the
  // two real Stripe test keys in `.env` are deleted here rather than inherited, which is the point.
  function probeWith(present) {
    const childEnv = { ...process.env };

    for (const name of STRIPE_VARIABLES) {
      delete childEnv[name];
    }

    delete childEnv.NODE_OPTIONS;
    Object.assign(childEnv, present);

    const run = spawnSync(
      process.execPath,
      [`--env-file=${EMPTY_ENV}`, "-e", PROBE],
      { cwd: ROOT, env: childEnv, encoding: "utf8" },
    );

    return {
      status: run.status,
      stderr: run.stderr ?? "",
      answer: () => JSON.parse(run.stdout || "{}"),
    };
  }

  it("reads nothing at import time, and names the variable that is missing at construction", () => {
    const none = probeWith({});
    const imported = none.answer();

    assert.equal(none.status, 0, none.stderr);
    assert.equal(
      imported.imported,
      true,
      "importing the module with no Stripe variables set does not throw, so a machine with no Stripe account can still build and run this suite",
    );
    assert.equal(imported.constructed, false);
    assert.equal(imported.name, "ProviderConfigurationError");
    assert.ok(
      imported.message.includes("STRIPE_SECRET_KEY"),
      `the sentence names the variable: ${imported.message}`,
    );
    assert.equal(imported.message.split("\n").length, 1, "one clear sentence");

    const withoutWebhook = probeWith({ STRIPE_SECRET_KEY: SECRET_KEY });

    assert.ok(
      withoutWebhook.answer().message.includes("STRIPE_WEBHOOK_SECRET"),
      withoutWebhook.answer().message,
    );

    // APP_URL is not a credential and is checked for the same reason: a session created with no
    // `success_url` is one Stripe refuses, and the refusal would arrive as a provider error about a
    // request that was never going to work.
    const withoutAppUrl = probeWith({
      STRIPE_SECRET_KEY: SECRET_KEY,
      STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    });

    assert.ok(
      withoutAppUrl.answer().message.includes("APP_URL"),
      withoutAppUrl.answer().message,
    );

    const all = probeWith({
      STRIPE_SECRET_KEY: SECRET_KEY,
      STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
      APP_URL,
    });

    assert.equal(all.answer().constructed, true, all.answer().message);
  });

  it("names the variable and never a value", () => {
    const probe = probeWith({
      STRIPE_SECRET_KEY: SECRET_KEY,
      // Present but empty, which is how a variable set to nothing in a deployment looks.
      STRIPE_WEBHOOK_SECRET: "",
      APP_URL,
    });
    const answer = probe.answer();

    assert.equal(answer.constructed, false);
    assert.ok(answer.message.includes("STRIPE_WEBHOOK_SECRET"));

    for (const value of [SECRET_KEY, WEBHOOK_SECRET, APP_URL]) {
      assert.ok(
        !answer.message.includes(value),
        "a credential in a message is a credential in a log, an error report and a screenshot",
      );
    }
  });

  it("exports two names, so a browser-side integration cannot be added quietly", () => {
    assert.deepEqual(Object.keys(stripeModule).sort(), [
      "STRIPE_SIGNATURE_HEADER",
      "createStripeProvider",
    ]);
  });
});

describe("what only this module is allowed to know", () => {
  it("is read by nothing under src/, and STRIPE_PUBLISHABLE_KEY is read by nothing at all", () => {
    const NAME = "STRIPE_PUBLISHABLE_KEY";
    const readers = [];
    const mentioned = [];

    for (const absolute of sourcesInSrc()) {
      const relative = repoRelative(absolute);
      // Stripped, because `stripe.ts` names this variable in a comment that explains why nothing reads
      // it. Counting that comment as a reader would make the case fail on the sentence that documents the
      // rule.
      const source = stripComments(readSource(absolute));

      // A read is `env.STRIPE_PUBLISHABLE_KEY`. The declaration in the schema and the entry in the list of
      // seven are not reads, and both have to stay: the variable was supplied, it is validated, and
      // `.env.example` documents it.
      if (/env\s*\.\s*STRIPE_PUBLISHABLE_KEY/.test(source)) {
        readers.push(relative);
      }

      if (source.includes(NAME)) {
        mentioned.push(relative);
      }
    }

    assert.deepEqual(
      readers,
      [],
      "hosted Checkout needs no Stripe.js, so nothing on the server reads a publishable key and nothing in the browser needs it inlined",
    );
    assert.deepEqual(mentioned.sort(), [CONFIG_FILE, ENV_FILE].sort());

    // And it is still declared, so the assertion above is about a variable that exists and is unused
    // rather than about one that was removed.
    assert.ok(readSource(join(ROOT, ENV_FILE)).includes(NAME));
    assert.ok(readSource(join(ROOT, CONFIG_FILE)).includes(NAME));

    // The stripper earns its place: `stripe.ts` mentions the name in prose and the raw scan would have
    // listed it, while its code still declares the provider.
    const stripeSource = readSource(
      join(ROOT, PROVIDER_DIRECTORY, "stripe.ts"),
    );

    assert.ok(
      stripeSource.includes(NAME),
      "the comment that explains the rule is still there",
    );
    assert.ok(
      !stripComments(stripeSource).includes(NAME),
      "and it is only a comment",
    );
    assert.ok(stripComments(stripeSource).includes("createStripeProvider"));
  });

  it("has no Stripe.js, no Elements and no Stripe SDK anywhere", () => {
    // The design is hosted Checkout: Stripe serves the page, this application redirects to it, and no
    // payment form is rendered here. A later prompt adding one would be a different design and a
    // different set of decisions, so it should fail a case first.
    const BROWSER_SIDE = [
      /@stripe\/stripe-js/,
      /@stripe\/react-stripe-js/,
      /\bloadStripe\b/,
      /\buseStripe\b/,
      /\buseElements\b/,
      /<Elements[\s>]/,
      /\bCardElement\b/,
      /\bPaymentElement\b/,
    ];
    const offenders = [];

    for (const absolute of sourcesInSrc()) {
      const source = readSource(absolute);

      for (const pattern of BROWSER_SIDE) {
        if (pattern.test(source)) {
          offenders.push(`${repoRelative(absolute)} (${pattern.source})`);
        }
      }
    }

    assert.deepEqual(offenders, []);

    // Neither SDK is installed either, so "nothing outside a provider module knows a wire format" holds by
    // construction: there is no library here that could know one for us.
    const manifest = JSON.parse(
      readFileSync(join(ROOT, "package.json"), "utf8"),
    );
    const dependencies = {
      ...manifest.dependencies,
      ...manifest.devDependencies,
    };

    for (const name of Object.keys(dependencies)) {
      assert.ok(
        !/^stripe$|^razorpay$|^@stripe\//.test(name),
        `${name} is a provider SDK, and this repository reaches both providers over the wire`,
      );
    }
  });

  it("mentions no Stripe endpoint outside configuration, and no Stripe header outside the provider modules", () => {
    const endpoints = [
      "api.stripe.com",
      "checkout.stripe.com",
      "js.stripe.com",
    ];
    const endpointOffenders = [];
    const headerOffenders = [];

    for (const absolute of sourcesInSrc()) {
      const relative = repoRelative(absolute);
      // Stripped, because a comment in `src/config/payments.ts` says what `Stripe-Signature` is verified
      // with and a comment in `transport.ts` names `api.stripe.com` to explain that its tests reach no
      // network. Both are prose about the rule, not a second place that knows it.
      const source = stripComments(readSource(absolute)).toLowerCase();

      if (
        relative !== CONFIG_FILE &&
        !relative.startsWith(PROVIDER_DIRECTORY)
      ) {
        for (const hostname of endpoints) {
          if (source.includes(hostname)) {
            endpointOffenders.push(`${relative} (${hostname})`);
          }
        }
      }

      if (!relative.startsWith(PROVIDER_DIRECTORY)) {
        // Case-insensitive, because an HTTP header name is case-insensitive and a route that wrote
        // `Stripe-Signature` would know the header just as surely as one that wrote it lower.
        if (source.includes(STRIPE_SIGNATURE_HEADER.toLowerCase())) {
          headerOffenders.push(relative);
        }
      }
    }

    assert.deepEqual(
      endpointOffenders,
      [],
      "a Stripe endpoint named outside configuration and the provider modules is a wire format in a second place",
    );
    assert.deepEqual(
      headerOffenders,
      [],
      "the webhook route in Prompt 35 has to import the header name rather than write it down again",
    );

    const config = readSource(join(ROOT, CONFIG_FILE));

    assert.ok(config.includes("api.stripe.com"));
    assert.ok(
      readSource(join(ROOT, PROVIDER_DIRECTORY, "stripe.ts")).includes(
        STRIPE_SIGNATURE_HEADER,
      ),
    );

    // Both scans are non-vacuous, and the reason they need the stripper is visible here: the raw text of
    // `payments.ts` names the header in a comment, the code does not, and the code still declares the
    // constant that owns it.
    assert.ok(
      config.toLowerCase().includes(STRIPE_SIGNATURE_HEADER.toLowerCase()),
    );
    assert.ok(
      !stripComments(config).toLowerCase().includes(STRIPE_SIGNATURE_HEADER),
    );
    assert.ok(
      stripComments(config).includes("STRIPE_SIGNATURE_TOLERANCE_SECONDS"),
    );
    assert.ok(
      stripComments(
        readSource(join(ROOT, PROVIDER_DIRECTORY, "stripe.ts")),
      ).includes(`"${STRIPE_SIGNATURE_HEADER}"`),
    );
  });
});
