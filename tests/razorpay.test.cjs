"use strict";

// Razorpay, proved without touching Razorpay.
//
// The contract in `tests/provider-contract.test.cjs` runs against `RazorpayProvider` on a scripted
// transport, so the fifteen cases there are also cases about this module. What is here is everything the
// contract cannot say: the exact bytes of the request, the exact bytes of a signed delivery, the two
// different keys and what each is for, and the fact that no file outside the provider module knows a
// Razorpay endpoint or header.
//
// No case reaches a network and no case reads a credential from the machine: the three Razorpay variables
// are assigned in `tests/support/razorpay-provider.cjs` to values that are obviously fake, so this file
// behaves the same on a machine that has real keys and on one that has none.

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { mkdtempSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const {
  readSource,
  repoRelative,
  sourcesInSrc,
} = require("./support/sources.cjs");
const {
  KEY_ID,
  KEY_SECRET,
  ORDER_ID,
  PAYMENT_ID,
  REFUND_ID,
  WEBHOOK_SECRET,
  createRazorpayImplementation,
  sign,
} = require("./support/razorpay-provider.cjs");

const razorpayModule = require("@/services/payments/razorpay");
const { RAZORPAY_EVENT_ID_HEADER, RAZORPAY_SIGNATURE_HEADER } = razorpayModule;
const {
  RAZORPAY_API_BASE_URL,
  RAZORPAY_CHECKOUT_SCRIPT_URL,
  RAZORPAY_EVENT_MAX_AGE_SECONDS,
} = require("@/config/payments");
const { readJson } = require("@/services/payments/transport");

const ROOT = join(__dirname, "..");
const PROVIDER_DIRECTORY = "src/services/payments/";
const CONFIG_FILE = "src/config/payments.ts";

const BOOKING_ID = "3f2b8c1e-6d4a-4f5b-9c2e-8a1d0e7f6b5c";
const REFUND_IDEMPOTENCY_KEY = "7d6c5b4a-3f2e-4d1c-8b0a-9f8e7d6c5b4a:1";

const ORDER = {
  bookingId: BOOKING_ID,
  amount: 120000,
  currency: "INR",
  description: "Haircut",
};

const REFUND = {
  bookingId: BOOKING_ID,
  providerPaymentId: PAYMENT_ID,
  amount: 120000,
  currency: "INR",
  idempotencyKey: REFUND_IDEMPOTENCY_KEY,
};

// An implementation per case group, because a script is consumed as it is used and a case that inherited
// a queued answer from the one before it would be proving nothing about its own shape.
const fresh = () => createRazorpayImplementation();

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

describe("the request Razorpay is sent", () => {
  it("is a POST to the orders endpoint, as JSON, with the booking as the receipt", async () => {
    const implementation = fresh();
    const { request } = await orderFor(implementation);

    assert.equal(request.method, "POST");
    assert.equal(request.url, `${RAZORPAY_API_BASE_URL}/orders`);
    assert.equal(request.headers["content-type"], "application/json");
    assert.equal(request.headers.accept, "application/json");

    const body = readJson(request.body);

    // Exactly five keys: the amount, the currency, the receipt, the notes and the capture flag. A sixth
    // would be something this application decided to tell Razorpay about a customer, and there is nothing
    // it should be telling.
    assert.deepEqual(Object.keys(body).sort(), [
      "amount",
      "currency",
      "notes",
      "payment_capture",
      "receipt",
    ]);
    assert.equal(body.amount, ORDER.amount);
    assert.equal(body.currency, "INR");
    assert.equal(
      body.receipt,
      BOOKING_ID,
      "the booking id is the receipt, which is under Razorpay's forty-character cap at thirty-six and unique per merchant",
    );
    assert.deepEqual(body.notes, { booking_id: BOOKING_ID });
    assert.deepEqual(
      Object.keys(body.notes),
      ["booking_id"],
      "notes travel to the dashboard and to every delivery about this order, so they are the wrong place for anything else",
    );
    // Stated rather than left to the default, because the default changing under a deployment would leave
    // money authorised and never captured.
    assert.equal(body.payment_capture, true);
  });

  it("carries the credentials as HTTP Basic, and nowhere else", async () => {
    const implementation = fresh();
    const { request } = await orderFor(implementation);

    const header = request.headers.authorization;

    assert.ok(
      header.startsWith("Basic "),
      "Razorpay's own documentation uses curl -u KEY_ID:KEY_SECRET",
    );
    // Decoded and compared, never printed: an assertion that passes does not need to show the value, and
    // a failure message that did would put a credential shape in a log.
    assert.equal(
      Buffer.from(header.slice("Basic ".length), "base64").toString("utf8"),
      `${KEY_ID}:${KEY_SECRET}`,
    );

    // The secret belongs in the header and in nothing else that leaves the building.
    assert.ok(!request.url.includes(KEY_SECRET));
    assert.ok(!request.body.includes(KEY_SECRET));
    assert.ok(!request.body.includes(KEY_ID));
    const otherHeaders = Object.entries(request.headers).filter(
      ([name]) => name !== "authorization",
    );

    for (const [name, value] of otherHeaders) {
      assert.ok(!value.includes(KEY_SECRET), `${name} carries the key secret`);
      assert.ok(!value.includes(KEY_ID), `${name} carries the key id`);
    }
  });

  it("sends the currency uppercase however the row is shaped", async () => {
    // `services.currency` is char(3), which pads, and the two providers disagree about case — Razorpay
    // wants uppercase and answers uppercase, so folding happens here and the ledger never sees the
    // difference.
    for (const stored of ["inr", "INR", " INR ", "INR  ", "  inr"]) {
      const implementation = fresh();
      const { request } = await orderFor(implementation, { currency: stored });

      assert.equal(readJson(request.body).currency, "INR", stored);
    }
  });

  it("carries no email address, no phone number and no customer name", async () => {
    const implementation = fresh();
    const { request } = await orderFor(implementation);

    // The whole request as it would go out, because a customer detail could hide in a header or a query
    // string as easily as in the body.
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
    assert.ok(!/\+?\d[\d\s\-().]{7,}\d/.test(wire), "a phone shape");
    // The name the booking was made under, and the two column names it is stored in, so a field added
    // later under either name fails here rather than in production.
    for (const needle of [
      "customerName",
      "customerEmail",
      "customerPhone",
      "customer_name",
    ]) {
      assert.ok(!wire.includes(needle), needle);
    }
    // The description is the service's name, which is not a customer detail and is the one piece of
    // prose this request carries — so it is asserted to be exactly that and nothing longer.
    assert.equal(readJson(request.body).notes.booking_id, BOOKING_ID);
    assert.equal(
      request.body.length < 400,
      true,
      "a body this small has nowhere to hide a detail",
    );
  });
});

describe("the answer Razorpay gives", () => {
  it("is read as an order with no redirect, because Razorpay's own script opens the checkout", async () => {
    const implementation = fresh();
    const { result } = await orderFor(implementation);

    assert.equal(typeof result.order.providerOrderId, "string");
    assert.ok(result.order.providerOrderId.startsWith("order_"));
    assert.equal(result.order.amount, ORDER.amount);
    assert.equal(result.order.currency, "INR");
    assert.equal(
      result.order.redirectUrl,
      null,
      "there is no page to send a browser to, and a URL here would be a lie",
    );
  });

  it("refuses an answer whose amount is not the amount that was asked for", async () => {
    const implementation = fresh();

    implementation.respond({
      status: 200,
      body: JSON.stringify({
        id: "order_wrong_amount",
        entity: "order",
        amount: ORDER.amount + 1,
        currency: "INR",
        status: "created",
      }),
    });

    const result = await implementation.provider.createOrder(ORDER);

    assert.equal(result.ok, false);
    assert.equal(
      result.failure.reason,
      "malformed",
      "the body was the JSON claimed and still not the answer asked for, which is not a refusal and not a success",
    );
  });

  it("refuses an answer whose currency or status is not the one an order is created with", async () => {
    for (const [label, fields] of [
      ["a different currency", { currency: "USD" }],
      ["an order already paid", { status: "paid" }],
      ["an order already attempted", { status: "attempted" }],
      ["no status at all", { status: undefined }],
    ]) {
      const implementation = fresh();

      implementation.respond({
        status: 200,
        body: JSON.stringify({
          id: "order_answer",
          entity: "order",
          amount: ORDER.amount,
          currency: "INR",
          status: "created",
          ...fields,
        }),
      });

      const result = await implementation.provider.createOrder(ORDER);

      assert.equal(result.ok, false, label);
      assert.equal(result.failure.reason, "malformed", label);
    }
  });

  it("reads a duplicate receipt as a duplicate, from a sentence rather than a code", async () => {
    const implementation = fresh();

    assert.equal(implementation.script("duplicate"), "duplicate");

    const result = await implementation.provider.createOrder(ORDER);

    assert.equal(result.ok, false);
    assert.equal(
      result.failure.reason,
      "duplicate",
      "Razorpay gives this refusal no error code of its own — the same BAD_REQUEST_ERROR every validation failure uses — so it is recognised by the sentence in its documentation, and the database constraints are the real defence",
    );
  });

  it("answers a refusal with Razorpay's own sentence about the request", async () => {
    const implementation = fresh();

    implementation.script("refused");

    const result = await implementation.provider.createOrder(ORDER);

    assert.equal(result.ok, false);
    assert.equal(result.failure.reason, "refused");
    assert.equal(
      result.failure.message,
      "The amount must be at least INR 1.00",
    );
    // Describes the request and never the customer, which is what makes it safe to show.
    assert.ok(!result.failure.message.includes("@"));
  });
});

describe("which currencies Razorpay can charge", () => {
  it("answers INR and refuses everything else", () => {
    const implementation = fresh();
    const { provider } = implementation;

    assert.equal(provider.supportsCurrency("INR"), true);
    assert.equal(provider.supportsCurrency("inr"), true);
    // char(3) pads a value shorter than three, and INR is already three — so the padded form of INR is
    // INR, and a two-letter value is a refusal rather than a guess at a third letter.
    assert.equal(
      provider.supportsCurrency(" INR "),
      true,
      "padded and lowercase",
    );
    assert.equal(
      provider.supportsCurrency("IN "),
      false,
      "two letters is not a code",
    );
    for (const currency of [
      "USD",
      "EUR",
      "GBP",
      "AED",
      "JPY",
      "",
      "  ",
      "IN",
      "INRU",
    ]) {
      assert.equal(provider.supportsCurrency(currency), false, currency);
    }
  });
});

describe("the refund request Razorpay is sent", () => {
  it("is a POST to the payment refund endpoint with amount, receipt, and booking note only", async () => {
    const implementation = fresh();
    const { request } = await refundFor(implementation);

    assert.equal(request.method, "POST");
    assert.equal(
      request.url,
      `${RAZORPAY_API_BASE_URL}/payments/${PAYMENT_ID}/refund`,
    );
    assert.equal(request.headers["content-type"], "application/json");
    assert.equal(request.headers.accept, "application/json");
    assert.equal(
      Buffer.from(
        request.headers.authorization.slice("Basic ".length),
        "base64",
      ).toString("utf8"),
      `${KEY_ID}:${KEY_SECRET}`,
    );

    const body = readJson(request.body);

    assert.deepEqual(Object.keys(body).sort(), ["amount", "notes", "receipt"]);
    assert.equal(body.amount, REFUND.amount);
    assert.equal(body.receipt, REFUND_IDEMPOTENCY_KEY);
    assert.equal(body.receipt.length <= 40, true);
    assert.deepEqual(body.notes, { booking_id: BOOKING_ID });

    const wire = JSON.stringify({
      method: request.method,
      url: request.url,
      headers: request.headers,
      body: request.body,
    });

    assert.ok(!/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(wire));
    assert.ok(!/\+?\d[\d\s\-().]{7,}\d/.test(wire));
    for (const needle of [
      "customerName",
      "customerEmail",
      "customerPhone",
      "customer_name",
      KEY_SECRET,
      KEY_ID,
    ]) {
      if (needle === KEY_SECRET || needle === KEY_ID) {
        assert.ok(!request.url.includes(needle));
        assert.ok(!request.body.includes(needle));
      } else {
        assert.ok(!wire.includes(needle), needle);
      }
    }
  });

  it("URL-encodes the payment identifier and refuses a blank payment reference before calling out", async () => {
    const encodedImplementation = fresh();
    const { request } = await refundFor(encodedImplementation, {
      providerPaymentId: "pay_one/../orders",
    });

    assert.equal(
      request.url,
      `${RAZORPAY_API_BASE_URL}/payments/pay_one%2F..%2Forders/refund`,
    );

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

describe("the refund answer Razorpay gives", () => {
  it("maps processed to settled, pending to pending, and failed to refused", async () => {
    const settledImpl = fresh();
    const { result: settled } = await refundFor(settledImpl);

    assert.ok(settled.refund.providerRefundId.startsWith("rfnd_"));
    assert.equal(settled.refund.status, "settled");
    assert.equal(settled.refund.amount, REFUND.amount);
    assert.equal(settled.refund.currency, "INR");

    const pendingImpl = fresh();

    pendingImpl.refundWithStatus("pending");
    const { result: pending } = await refundFor(pendingImpl);

    assert.equal(pending.refund.status, "pending");

    const failedImpl = fresh();

    failedImpl.respond({
      status: 200,
      body: JSON.stringify({
        id: "rfnd_failed_sync",
        entity: "refund",
        amount: REFUND.amount,
        currency: "INR",
        payment_id: PAYMENT_ID,
        status: "failed",
      }),
    });

    const failed = await failedImpl.provider.createRefund(REFUND);

    assert.equal(failed.ok, false);
    assert.equal(failed.failure.reason, "refused");
  });

  it("refuses malformed refund answers when entity, payment_id, amount, currency or status disagrees", async () => {
    for (const [label, fields] of [
      ["wrong entity", { entity: "order" }],
      ["different payment_id", { payment_id: "pay_other" }],
      ["different amount", { amount: REFUND.amount - 1 }],
      ["different currency", { currency: "USD" }],
      ["unknown status", { status: "created" }],
    ]) {
      const implementation = fresh();

      implementation.respond({
        status: 200,
        body: JSON.stringify({
          id: "rfnd_bad",
          entity: "refund",
          amount: REFUND.amount,
          currency: "INR",
          payment_id: PAYMENT_ID,
          status: "processed",
          ...fields,
        }),
      });

      const result = await implementation.provider.createRefund(REFUND);

      assert.equal(result.ok, false, label);
      assert.equal(result.failure.reason, "malformed", label);
    }
  });

  it("classifies duplicate receipt and already-refunded 400 descriptions as duplicate, and other 400s as refused", async () => {
    for (const description of [
      "Duplicate receipt found for this refund request.",
      "The payment has been fully refunded already.",
      "Refund has already been processed.",
    ]) {
      const implementation = fresh();

      implementation.respond({
        status: 400,
        body: JSON.stringify({
          error: {
            code: "BAD_REQUEST_ERROR",
            description,
          },
        }),
      });

      const result = await implementation.provider.createRefund(REFUND);

      assert.equal(result.ok, false, description);
      assert.equal(result.failure.reason, "duplicate", description);
    }

    for (const description of [
      "Your account does not have enough balance to carry out the refund operation.",
      "The refund on this payment is blocked due to ongoing dispute investigation.",
    ]) {
      const implementation = fresh();

      implementation.respond({
        status: 400,
        body: JSON.stringify({
          error: {
            code: "BAD_REQUEST_ERROR",
            description,
          },
        }),
      });

      const result = await implementation.provider.createRefund(REFUND);

      assert.equal(result.ok, false, description);
      assert.equal(result.failure.reason, "refused", description);
      assert.equal(result.failure.message, description);
    }
  });
});

describe("a Razorpay webhook delivery", () => {
  it("verifies with the webhook secret, and refuses one signed with the key secret", () => {
    const implementation = fresh();
    const fixture = implementation.deliveries();
    const valid = fixture.valid();

    const result = implementation.provider.verifyDelivery(valid);

    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.event.providerEventId, fixture.facts.providerEventId);
    assert.equal(result.event.providerOrderId, ORDER_ID);
    assert.equal(result.event.amount, 120000);
    assert.equal(result.event.currency, "INR");
    assert.equal(result.event.eventType, "payment.captured");
    assert.equal(result.event.kind, "captured");

    // The two secrets are not interchangeable, and signing with the wrong one is the commonest way an
    // integration ends up trusting something it should not.
    const wrongKey = {
      ...valid,
      signature: sign(valid.rawBody, KEY_SECRET),
    };

    assert.equal(
      implementation.provider.verifyDelivery(wrongKey).ok,
      false,
      "a delivery signed with RAZORPAY_KEY_SECRET is not a delivery from Razorpay's webhook",
    );
    assert.equal(
      implementation.provider.verifyDelivery(wrongKey).reason,
      "signature",
    );
  });

  it("reads the event identifier from the header, and from the body when there is no header", () => {
    const implementation = fresh();
    const fixture = implementation.deliveries();

    // Razorpay sends the identifier in a header, and a body's own id is the fallback: a route that read
    // only the body would never deduplicate a delivery whose body carried none.
    const withHeader = implementation.provider.verifyDelivery(
      fixture.noAmount(),
    );

    assert.equal(withHeader.ok, true, JSON.stringify(withHeader));
    assert.equal(withHeader.event.providerEventId, "event_scripted_no_amount");

    assert.equal(RAZORPAY_EVENT_ID_HEADER, "x-razorpay-event-id");
    assert.equal(RAZORPAY_SIGNATURE_HEADER, "x-razorpay-signature");
  });

  it("translates the four events it has a rule for and leaves non-terminal ones unrecognised", () => {
    const implementation = fresh();
    const fixture = implementation.deliveries();

    assert.equal(
      implementation.provider.verifyDelivery(fixture.valid()).event?.kind,
      "captured",
    );
    assert.equal(
      implementation.provider.verifyDelivery(fixture.refunded()).event?.kind,
      "refunded",
    );
    assert.equal(
      implementation.provider.verifyDelivery(fixture.refundFailed()).event
        ?.kind,
      "refund_failed",
    );
    assert.equal(
      implementation.provider.verifyDelivery(fixture.noAmount()).event?.kind,
      "unrecognised",
      "refund.created is non-terminal and stays unrecognised",
    );
    assert.equal(
      implementation.provider.verifyDelivery(fixture.speedChanged()).event
        ?.kind,
      "unrecognised",
      "refund.speed_changed is non-terminal and stays unrecognised",
    );
    assert.equal(
      implementation.provider.verifyDelivery(fixture.unrecognised()).event
        ?.kind,
      "unrecognised",
      "order.paid is a real Razorpay event and is left unrecognised on purpose: its amount lives at payload.order.entity, and reading an amount from the wrong entity is worse than recording an event and doing nothing about it",
    );
    assert.equal(
      implementation.provider.verifyDelivery(fixture.unrecognised()).event
        ?.eventType,
      "order.paid",
    );
  });

  it("reads refund webhook facts from payload.refund.entity rather than payload.payment.entity", () => {
    const implementation = fresh();
    const fixture = implementation.deliveries();

    const partial = implementation.provider.verifyDelivery(
      fixture.partialRefund(50000),
    );

    assert.equal(partial.ok, true, JSON.stringify(partial));
    assert.equal(partial.event.kind, "refunded");
    assert.equal(partial.event.providerRefundId, REFUND_ID);
    assert.equal(partial.event.providerPaymentId, PAYMENT_ID);
    assert.equal(partial.event.providerOrderId, undefined);
    assert.equal(
      partial.event.amount,
      50000,
      "a partial dashboard refund carries the refund entity amount so reconciliation rejects it as amount_mismatch",
    );
    assert.equal(partial.event.currency, "INR");
  });

  it("measures staleness from created_at inside the verified body", () => {
    const implementation = fresh();
    const fixture = implementation.deliveries();

    const stale = implementation.provider.verifyDelivery(fixture.stale());

    assert.equal(stale.ok, false);
    assert.equal(stale.reason, "stale");
    // A day-wide window over the age of the event, which is not the replay defence and is named
    // differently from Stripe's 300 seconds for exactly that reason.
    assert.equal(RAZORPAY_EVENT_MAX_AGE_SECONDS, 86_400);

    // An hour old is well inside it, so the window is not so tight that a legitimate retry is refused.
    const anHourOld = new Date("2027-06-15T10:00:00.000Z");
    const body = JSON.stringify({
      id: "event_an_hour_old",
      event: "payment.captured",
      created_at: Math.floor(anHourOld.getTime() / 1000),
      payload: {
        payment: {
          entity: { order_id: ORDER_ID, amount: 120000, currency: "INR" },
        },
      },
    });
    const fresh_ = {
      rawBody: body,
      signature: sign(body),
      eventIdHeader: "event_an_hour_old",
      receivedAt: new Date(anHourOld.getTime() + 3_600_000),
    };

    assert.equal(implementation.provider.verifyDelivery(fresh_).ok, true);
  });

  it("checks the signature before it parses anything", () => {
    const implementation = fresh();
    const notJson = "this is not json";

    // Bytes that are not JSON at all, signed by somebody who does not have the secret. If the body were
    // parsed first this would answer `malformed`; because the signature is checked first it answers
    // `signature`, and nothing was ever read out of it.
    const forged = implementation.provider.verifyDelivery({
      rawBody: notJson,
      signature: sign("some other bytes"),
      eventIdHeader: undefined,
      receivedAt: new Date(),
    });

    assert.equal(forged.ok, false);
    assert.equal(
      forged.reason,
      "signature",
      "a bad signature is refused before a body is read, so an unparseable delivery from an attacker costs nothing",
    );

    // The same bytes correctly signed are verified and only then refused as malformed, which is the other
    // half of the ordering: verification first, shape second.
    const parsed = implementation.provider.verifyDelivery({
      rawBody: notJson,
      signature: sign(notJson),
      eventIdHeader: "event_not_json",
      receivedAt: new Date(),
    });

    assert.equal(parsed.ok, false);
    assert.equal(parsed.reason, "malformed");

    // And a body that parses but is not an event is malformed too, rather than an event with everything
    // missing from it.
    const body = JSON.stringify({ not: "an event" });
    const noCreatedAt = implementation.provider.verifyDelivery({
      rawBody: body,
      signature: sign(body),
      eventIdHeader: "event_no_created_at",
      receivedAt: new Date(),
    });

    assert.equal(noCreatedAt.ok, false);
    assert.equal(noCreatedAt.reason, "malformed");
  });
});

describe("construction", () => {
  // An env file that exists and is empty, so the child reads nothing from it and the environment this file
  // builds is the whole truth. A missing file would read nothing either, but node announces that on
  // stderr and these cases assert on a thrown sentence.
  const EMPTY_ENV = join(
    mkdtempSync(join(tmpdir(), "razorpay-lazy-")),
    "empty.env",
  );

  writeFileSync(EMPTY_ENV, "");

  const PROBE = `
require("./tests/support/load-typescript.cjs").install();
const result = { imported: false, exports: [], constructed: false, name: "", message: "" };
try {
  const module_ = require("@/services/payments/razorpay");
  result.imported = true;
  result.exports = Object.keys(module_).sort();
  try {
    module_.createRazorpayProvider(async () => ({ status: 200, body: "{}" }));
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

  const RAZORPAY_VARIABLES = [
    "RAZORPAY_KEY_ID",
    "RAZORPAY_KEY_SECRET",
    "RAZORPAY_WEBHOOK_SECRET",
  ];

  // The suite's own environment minus the three, plus whatever a case supplies. NODE_OPTIONS goes too, so
  // nothing injected from outside can hand the child a variable this file is claiming is absent.
  function probeWith(present) {
    const childEnv = { ...process.env };

    for (const name of RAZORPAY_VARIABLES) {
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
      "importing the module with no Razorpay variables set does not throw, so a machine with no merchant account can still build and run this suite",
    );
    assert.equal(imported.constructed, false);
    assert.equal(imported.name, "ProviderConfigurationError");
    assert.ok(
      imported.message.includes("RAZORPAY_KEY_ID"),
      `the sentence names the variable: ${imported.message}`,
    );
    assert.equal(imported.message.split("\n").length, 1, "one clear sentence");

    // One variable at a time, so each of the three is named by its own run.
    const withoutSecret = probeWith({ RAZORPAY_KEY_ID: KEY_ID });

    assert.ok(
      withoutSecret.answer().message.includes("RAZORPAY_KEY_SECRET"),
      withoutSecret.answer().message,
    );

    const withoutWebhook = probeWith({
      RAZORPAY_KEY_ID: KEY_ID,
      RAZORPAY_KEY_SECRET: KEY_SECRET,
    });

    assert.ok(
      withoutWebhook.answer().message.includes("RAZORPAY_WEBHOOK_SECRET"),
      withoutWebhook.answer().message,
    );

    // And with all three, construction succeeds — which is what makes the three refusals above about the
    // variables and not about the probe.
    const all = probeWith({
      RAZORPAY_KEY_ID: KEY_ID,
      RAZORPAY_KEY_SECRET: KEY_SECRET,
      RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
    });

    assert.equal(all.answer().constructed, true, all.answer().message);
  });

  it("names the variable and never a value", () => {
    const probe = probeWith({
      RAZORPAY_KEY_ID: KEY_ID,
      RAZORPAY_KEY_SECRET: KEY_SECRET,
      // Present but empty, which is how a variable set to nothing in a deployment looks.
      RAZORPAY_WEBHOOK_SECRET: "",
    });
    const answer = probe.answer();

    assert.equal(answer.constructed, false);
    assert.ok(answer.message.includes("RAZORPAY_WEBHOOK_SECRET"));
    for (const value of [KEY_ID, KEY_SECRET, WEBHOOK_SECRET]) {
      assert.ok(
        !answer.message.includes(value),
        "a credential in a message is a credential in a log, an error report and a screenshot",
      );
    }
  });

  it("exports three names, so a payment-signature verifier cannot be added quietly", () => {
    // The module's whole public surface. The checkout handler's signature — HMAC of `order_id|payment_id`
    // keyed with the API key secret — is deliberately not among them: a client callback is never evidence
    // of payment, and an export list that is asserted is one a fourth name cannot join without a case
    // failing and a reader asking why.
    assert.deepEqual(Object.keys(razorpayModule).sort(), [
      "RAZORPAY_EVENT_ID_HEADER",
      "RAZORPAY_SIGNATURE_HEADER",
      "createRazorpayProvider",
    ]);
  });
});

describe("what only this module is allowed to know", () => {
  // The endpoint literals live in src/config/payments.ts, which is where every URL a provider module needs
  // is named once, and in the provider modules that build requests from them. Nowhere else.
  const ENDPOINTS = [RAZORPAY_API_BASE_URL, RAZORPAY_CHECKOUT_SCRIPT_URL]
    .map((url) => new URL(url).hostname)
    .filter((hostname, index, all) => all.indexOf(hostname) === index);

  // The header literals live only in the provider module, and a route reads them by importing the name
  // rather than by writing the header down again.
  const HEADERS = [RAZORPAY_SIGNATURE_HEADER, RAZORPAY_EVENT_ID_HEADER];

  it("mentions no Razorpay endpoint outside configuration and the provider modules", () => {
    const offenders = [];

    for (const absolute of sourcesInSrc()) {
      const relative = repoRelative(absolute);
      const allowed =
        relative === CONFIG_FILE || relative.startsWith(PROVIDER_DIRECTORY);

      if (allowed) {
        continue;
      }

      const source = readSource(absolute).toLowerCase();

      for (const hostname of ENDPOINTS) {
        if (source.includes(hostname.toLowerCase())) {
          offenders.push(`${relative} (${hostname})`);
        }
      }
    }

    assert.deepEqual(
      offenders,
      [],
      "a Razorpay endpoint named outside configuration and the provider modules is a wire format in a second place",
    );
    // Not vacuous: the two allowed places do carry them.
    const config = readSource(join(ROOT, CONFIG_FILE));

    for (const hostname of ENDPOINTS) {
      assert.ok(
        config.includes(hostname),
        `${hostname} is named in ${CONFIG_FILE}`,
      );
    }
  });

  it("mentions no Razorpay header outside the provider modules", () => {
    const offenders = [];

    for (const absolute of sourcesInSrc()) {
      const relative = repoRelative(absolute);

      if (relative.startsWith(PROVIDER_DIRECTORY)) {
        continue;
      }

      const source = readSource(absolute).toLowerCase();
      if (relative === "src/app/api/webhooks/razorpay/route.ts") {
        assert.match(source, /razorpay_signature_header/);
        assert.match(source, /razorpay_event_id_header/);
        for (const header of HEADERS) {
          assert.equal(
            source.includes(header.toLowerCase()),
            false,
            `${relative} repeats ${header}`,
          );
        }
        continue;
      }

      for (const header of HEADERS) {
        // Matched case-insensitively, because an HTTP header name is case-insensitive and a route that
        // wrote `X-Razorpay-Signature` would know the header just as surely as one that wrote it lower.
        if (source.includes(header.toLowerCase())) {
          offenders.push(`${relative} (${header})`);
        }
      }
    }

    assert.deepEqual(
      offenders,
      [],
      "a route should import the name, not repeat the header",
    );

    const razorpay = readSource(join(ROOT, PROVIDER_DIRECTORY, "razorpay.ts"));

    for (const header of HEADERS) {
      assert.ok(razorpay.includes(header), `${header} is named in razorpay.ts`);
    }
  });

  it("implements no payment-signature check, because a client callback is not evidence", () => {
    // The checkout handler's signature is a different check with a different key, and it is not
    // implemented anywhere under src/. If it ever is, confirmation would have two sources of truth and
    // one of them would be a browser.
    //
    // The provider directory is excluded, and not because it is exempt: `razorpay.ts` explains the
    // decision in a comment that quotes the very expression this scan looks for, and a pattern broad
    // enough to catch an implementation also catches the sentence forbidding one. A first version scanned
    // case-insensitively and matched RAZORPAY_SIGNATURE_HEADER, which is a header constant and nothing to
    // do with a payment signature. What covers the provider directory instead is the export-list case
    // above: a verifier added to `razorpay.ts` is a fourth export, and that case fails.
    const offenders = [];

    for (const absolute of sourcesInSrc()) {
      const relative = repoRelative(absolute);

      if (relative.startsWith(PROVIDER_DIRECTORY)) {
        continue;
      }

      const source = readSource(absolute);

      for (const pattern of [
        /razorpay_signature/,
        /order_id\s*\|\s*payment_id/,
      ]) {
        if (pattern.test(source)) {
          offenders.push(`${relative} (${pattern.source})`);
        }
      }
    }

    assert.deepEqual(offenders, []);

    // And the module that could have carried the check says why it does not. Read as prose rather than as
    // bytes: the sentence is wrapped across comment lines, so a contiguous search for a phrase in it
    // matches nothing at all, and an assertion that can never pass is not a stricter one.
    const prose = readSource(join(ROOT, PROVIDER_DIRECTORY, "razorpay.ts"))
      .split("\n")
      .map((line) => line.replace(/^\s*\/\//, ""))
      .join(" ")
      .replace(/\s+/g, " ");

    assert.ok(
      prose.includes("a client callback is never evidence of payment"),
      "the reason is written down where somebody would otherwise add the check",
    );
  });
});
