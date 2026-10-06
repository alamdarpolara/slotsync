"use strict";

const assert = require("node:assert/strict");
const { after, before, describe, it } = require("node:test");
const { eq, sql } = require("drizzle-orm");

require("./support/load-typescript.cjs").install();

// Provider scripts must be required before the DB harness so env memoisation sees both fake credential sets.
const { createRazorpayScript } = require("./support/razorpay-provider.cjs");
const { createStripeScript } = require("./support/stripe-provider.cjs");

const {
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");
const {
  countedStatements,
  textsOf,
} = require("./support/count-statements.cjs");
const { inFlight } = require("./support/in-flight.cjs");

const { REFUND_CLAIM_LEASE_SECONDS } = require("@/config/payments");
const {
  refundPayment,
  sweepRequiredRefunds,
} = require("@/services/payments/refunds");
const { readForm, readJson } = require("@/services/payments/transport");

const KOLKATA = "Asia/Kolkata";
const NOW = new Date("2027-06-15T06:00:00.000Z");
const STARTS_AT = new Date("2027-06-20T05:00:00.000Z");
const ENDS_AT = new Date("2027-06-20T06:00:00.000Z");

const observed = {};
let slotOffset = 0;

async function addCancelledBooking(serviceId) {
  slotOffset += 1;
  const startsAt = new Date(STARTS_AT.getTime() + slotOffset * 7_200_000);
  const endsAt = new Date(ENDS_AT.getTime() + slotOffset * 7_200_000);

  const [row] = await db
    .insert(schema.bookings)
    .values({
      serviceId,
      startsAt,
      endsAt,
      status: "cancelled",
      holdExpiresAt: null,
      customerName: "Ada Lovelace",
      customerEmail: "ada@example.com",
      customerPhone: "+919876543210",
    })
    .returning();

  return row;
}

async function addPaymentRow(bookingId, overrides = {}) {
  const [row] = await db
    .insert(schema.payments)
    .values({
      bookingId,
      provider: "razorpay",
      providerOrderId: `order_seed_${Math.random().toString(36).slice(2, 10)}`,
      providerPaymentId: `pay_seed_${Math.random().toString(36).slice(2, 10)}`,
      amount: 120000,
      currency: "INR",
      status: "captured",
      refundRequired: true,
      updatedAt: NOW,
      ...overrides,
    })
    .returning();

  return row;
}

async function paymentById(paymentId) {
  const [row] = await db
    .select()
    .from(schema.payments)
    .where(eq(schema.payments.id, paymentId));

  return row;
}

async function reset() {
  await db.delete(schema.payments);
  await db.delete(schema.reminders);
  await db.delete(schema.bookings);
}

async function warmPool(count = 4) {
  await Promise.all(
    Array.from({ length: count }, (_, index) =>
      db.transaction((tx) => tx.execute(sql.raw(`select ${index + 1}`))),
    ),
  );
}

before(async () => {
  await emptyEveryTable();
  await seedBusiness(KOLKATA);

  observed.inrService = await addService({
    name: "Consultation INR",
    durationMinutes: 60,
    price: 120000,
    currency: "INR",
    isActive: true,
  });

  observed.usdService = await addService({
    name: "Consultation USD",
    durationMinutes: 60,
    price: 5000,
    currency: "USD",
    isActive: true,
  });
});

after(async () => {
  await emptyEveryTable();
  await close();
});

describe("refusals and idempotency before any provider call", () => {
  it("refuses missing or non-refundable rows without calling the transport", async () => {
    await reset();

    const script = createRazorpayScript();

    const missing = await refundPayment(
      "00000000-0000-4000-8000-000000000000",
      { now: NOW, transport: script.transport },
    );

    assert.deepEqual(missing, {
      status: "not_refundable",
      reason: "payment_not_found",
    });

    const bookingA = await addCancelledBooking(observed.inrService.id);
    const createdRow = await addPaymentRow(bookingA.id, {
      status: "created",
      providerPaymentId: null,
      refundRequired: false,
    });

    const bookingB = await addCancelledBooking(observed.inrService.id);
    const capturedNoFlag = await addPaymentRow(bookingB.id, {
      status: "captured",
      refundRequired: false,
    });

    for (const row of [createdRow, capturedNoFlag]) {
      const outcome = await refundPayment(row.id, {
        now: NOW,
        transport: script.transport,
      });

      assert.deepEqual(outcome, {
        status: "not_refundable",
        reason: "not_required",
      });
    }

    assert.equal(script.requests.length, 0);
  });

  it("answers already_refunded without touching the transport when the row is already refunded", async () => {
    await reset();

    const script = createRazorpayScript();
    const booking = await addCancelledBooking(observed.inrService.id);
    const settled = await addPaymentRow(booking.id, {
      status: "refunded",
      refundRequired: false,
      providerRefundId: "rfnd_already_settled",
    });

    const outcome = await refundPayment(settled.id, {
      now: NOW,
      transport: script.transport,
    });

    assert.equal(outcome.status, "already_refunded");
    assert.equal(outcome.payment.providerRefundId, "rfnd_already_settled");
    assert.equal(script.requests.length, 0);
  });
});

describe("synchronous and asynchronous provider outcomes", () => {
  it("settles Razorpay and Stripe refunds using payments.provider and ${id}:${attempt} idempotency keys", async () => {
    await reset();

    const rzpScript = createRazorpayScript();
    const inrBooking = await addCancelledBooking(observed.inrService.id);
    const rzpPayment = await addPaymentRow(inrBooking.id, {
      provider: "razorpay",
      providerPaymentId: "pay_live_inr_one",
      amount: 120000,
      currency: "INR",
    });

    const rzpOutcome = await refundPayment(rzpPayment.id, {
      now: NOW,
      transport: rzpScript.transport,
    });

    assert.equal(rzpOutcome.status, "refunded", JSON.stringify(rzpOutcome));
    assert.ok(rzpOutcome.payment.providerRefundId.startsWith("rfnd_"));
    assert.equal(rzpScript.requests.length, 1);

    const rzpBody = readJson(rzpScript.requests[0].body);

    assert.equal(rzpBody.receipt, `${rzpPayment.id}:1`);
    assert.equal(rzpBody.receipt.length <= 40, true);
    assert.deepEqual(rzpBody.notes, { booking_id: inrBooking.id });

    const rzpStored = await paymentById(rzpPayment.id);

    assert.equal(rzpStored.status, "refunded");
    assert.equal(rzpStored.refundRequired, false);
    assert.equal(
      rzpStored.providerRefundId,
      rzpOutcome.payment.providerRefundId,
    );
    assert.equal(rzpStored.refundClaimedAt, null);
    assert.equal(rzpStored.refundAttempt, 1);

    const stripeScript = createStripeScript();

    stripeScript.expectRefundCurrency("USD");
    const usdBooking = await addCancelledBooking(observed.usdService.id);
    const stripePayment = await addPaymentRow(usdBooking.id, {
      provider: "stripe",
      providerOrderId: "cs_test_live_usd_one",
      providerPaymentId: "pi_live_usd_one",
      amount: 5000,
      currency: "USD",
    });

    const stripeOutcome = await refundPayment(stripePayment.id, {
      now: NOW,
      transport: stripeScript.transport,
    });

    assert.equal(
      stripeOutcome.status,
      "refunded",
      JSON.stringify(stripeOutcome),
    );
    assert.ok(stripeOutcome.payment.providerRefundId.startsWith("re_"));
    assert.equal(stripeScript.requests.length, 1);
    assert.equal(
      stripeScript.requests[0].headers["idempotency-key"],
      `${stripePayment.id}:1`,
    );

    const stripeFields = readForm(stripeScript.requests[0].body);

    assert.equal(stripeFields.payment_intent, "pi_live_usd_one");
    assert.equal(stripeFields.amount, "5000");
    assert.equal(stripeFields["metadata[booking_id]"], usdBooking.id);

    const stripeStored = await paymentById(stripePayment.id);

    assert.equal(stripeStored.status, "refunded");
    assert.equal(stripeStored.refundRequired, false);
    assert.equal(
      stripeStored.providerRefundId,
      stripeOutcome.payment.providerRefundId,
    );
    assert.equal(stripeStored.refundClaimedAt, null);
  });

  it("records a pending refund and blocks duplicate outbound calls until the webhook arrives", async () => {
    await reset();

    const script = createRazorpayScript();

    script.refundWithStatus("pending");

    const booking = await addCancelledBooking(observed.inrService.id);
    const payment = await addPaymentRow(booking.id);

    const first = await refundPayment(payment.id, {
      now: NOW,
      transport: script.transport,
    });

    assert.equal(first.status, "pending", JSON.stringify(first));
    assert.ok(first.payment.providerRefundId.startsWith("rfnd_"));
    assert.equal(script.requests.length, 1);

    const stored = await paymentById(payment.id);

    assert.equal(stored.status, "captured");
    assert.equal(stored.refundRequired, true);
    assert.equal(stored.providerRefundId, first.payment.providerRefundId);
    assert.equal(stored.refundClaimedAt, null);

    // A second call must not POST a second refund while the first is pending at the bank.
    const second = await refundPayment(payment.id, {
      now: new Date(NOW.getTime() + 120_000),
      transport: script.transport,
    });

    assert.equal(second.status, "in_progress");
    assert.equal(
      second.payment.providerRefundId,
      first.payment.providerRefundId,
    );
    assert.equal(script.requests.length, 1);
  });
});

describe("failure handling, attempt counter, and lease recovery", () => {
  it("preserves refund_attempt across timeouts and 5xx so the retry reuses the same idempotency key", async () => {
    await reset();

    const booking = await addCancelledBooking(observed.inrService.id);
    const payment = await addPaymentRow(booking.id);

    const timeoutScript = createRazorpayScript();

    timeoutScript.failWith({ reason: "timeout", message: "timed out" });
    const timedOut = await refundPayment(payment.id, {
      now: NOW,
      transport: timeoutScript.transport,
    });

    assert.equal(timedOut.status, "failed");
    assert.equal(timedOut.reason, "timeout");

    const afterTimeout = await paymentById(payment.id);

    assert.equal(afterTimeout.refundClaimedAt, null);
    assert.equal(afterTimeout.refundAttempt, 1);
    assert.equal(afterTimeout.refundRequired, true);

    const fiveHundredScript = createRazorpayScript();

    fiveHundredScript.failWith({ reason: "unavailable", message: "503" });
    const unavailable = await refundPayment(payment.id, {
      now: NOW,
      transport: fiveHundredScript.transport,
    });

    assert.equal(unavailable.status, "failed");
    assert.equal(unavailable.reason, "unavailable");

    const afterUnavailable = await paymentById(payment.id);

    assert.equal(afterUnavailable.refundAttempt, 1);

    const retryScript = createRazorpayScript();
    const recovered = await refundPayment(payment.id, {
      now: NOW,
      transport: retryScript.transport,
    });

    assert.equal(recovered.status, "refunded");
    assert.equal(
      readJson(retryScript.requests[0].body).receipt,
      `${payment.id}:1`,
    );
  });

  it("increments refund_attempt on explicit provider refusal so the next retry gets a fresh key", async () => {
    await reset();

    const booking = await addCancelledBooking(observed.inrService.id);
    const payment = await addPaymentRow(booking.id);

    const refusedScript = createRazorpayScript();

    refusedScript.script("refused");

    const refused = await refundPayment(payment.id, {
      now: NOW,
      transport: refusedScript.transport,
    });

    assert.equal(refused.status, "failed");
    assert.equal(refused.reason, "refused");
    assert.equal(refused.payment.attempt, 2);

    const afterRefusal = await paymentById(payment.id);

    assert.equal(afterRefusal.refundClaimedAt, null);
    assert.equal(afterRefusal.refundAttempt, 2);
    assert.equal(afterRefusal.refundRequired, true);

    const retryScript = createRazorpayScript();
    const succeeded = await refundPayment(payment.id, {
      now: NOW,
      transport: retryScript.transport,
    });

    assert.equal(succeeded.status, "refunded");
    assert.equal(
      readJson(retryScript.requests[0].body).receipt,
      `${payment.id}:2`,
    );
  });

  it("respects the 60-second claim lease and reclaims an expired lease after a worker crash", async () => {
    await reset();

    assert.equal(REFUND_CLAIM_LEASE_SECONDS, 60);

    const booking = await addCancelledBooking(observed.inrService.id);
    const claimedAt = new Date(NOW.getTime() - 59_000);
    const payment = await addPaymentRow(booking.id, {
      refundClaimedAt: claimedAt,
    });

    const script = createRazorpayScript();

    // Still inside the 60-second lease: untouched.
    const active = await refundPayment(payment.id, {
      now: NOW,
      transport: script.transport,
    });

    assert.equal(active.status, "in_progress");
    assert.equal(script.requests.length, 0);

    // At 60 seconds (`claimedAt <= now - 60s`), the crashed lease is reclaimed and settled.
    const reclaimed = await refundPayment(payment.id, {
      now: new Date(claimedAt.getTime() + 60_000),
      transport: script.transport,
    });

    assert.equal(reclaimed.status, "refunded");
    assert.equal(script.requests.length, 1);
  });
});

describe("two-transaction boundary and concurrency", () => {
  it("runs two short transactions with the outbound HTTP call strictly between them", async () => {
    await reset();

    const booking = await addCancelledBooking(observed.inrService.id);
    const payment = await addPaymentRow(booking.id);
    const script = createRazorpayScript();

    const { result, statements } = await countedStatements(() =>
      refundPayment(payment.id, {
        now: NOW,
        transport: script.transport,
      }),
    );

    assert.equal(result.status, "refunded");

    const texts = textsOf(statements);
    const begins = texts.filter((text) => /^begin/i.test(text)).length;
    const commits = texts.filter((text) => /^commit/i.test(text)).length;

    assert.equal(begins, 2, texts.join(" | "));
    assert.equal(commits, 2, texts.join(" | "));
    assert.equal(texts.length, 6, texts.join(" | "));
    assert.match(texts[1], /^update "payments" set "refund_claimed_at"/i);
    assert.match(texts[2], /^commit/i);
    assert.match(texts[3], /^begin/i);
    assert.match(
      texts[4],
      /^update "payments" set .*"provider_refund_id".*"status"/i,
    );
    assert.equal(script.requests.length, 1);
  });

  it("allows only one winner under concurrent inFlight calls and makes one provider request", async () => {
    await reset();
    await warmPool(4);

    const booking = await addCancelledBooking(observed.inrService.id);
    const payment = await addPaymentRow(booking.id);
    const script = createRazorpayScript();

    const slowTransport = async (request) => {
      await new Promise((resolve) => setTimeout(resolve, 40));

      return script.transport(request);
    };

    const run = await inFlight(
      Array.from(
        { length: 4 },
        () => () =>
          refundPayment(payment.id, {
            now: NOW,
            transport: slowTransport,
          }),
      ),
    );

    assert.ok(
      run.peakInFlight >= 2,
      `expected concurrent overlap >= 2, got ${run.peakInFlight}`,
    );
    assert.equal(run.unattributed, 0);
    assert.equal(script.requests.length, 1);

    const statuses = run.results.map((item) => item.status).sort();

    assert.deepEqual(statuses, [
      "in_progress",
      "in_progress",
      "in_progress",
      "refunded",
    ]);
  });

  it("handles a webhook settling the row before the outbound HTTP call returns", async () => {
    await reset();

    const booking = await addCancelledBooking(observed.inrService.id);
    const payment = await addPaymentRow(booking.id);
    const script = createRazorpayScript();

    const racingTransport = async (request) => {
      const response = await script.transport(request);
      const parsed = readJson(response.body);

      // Simulate the verified refund webhook settling the row before HTTP returns.
      await db
        .update(schema.payments)
        .set({
          status: "refunded",
          refundRequired: false,
          providerRefundId: parsed.id,
          refundClaimedAt: null,
          updatedAt: NOW,
        })
        .where(eq(schema.payments.id, payment.id));

      return response;
    };

    const outcome = await refundPayment(payment.id, {
      now: NOW,
      transport: racingTransport,
    });

    assert.equal(outcome.status, "already_refunded");
    assert.ok(outcome.payment.providerRefundId.startsWith("rfnd_"));
  });
});

describe("sweepRequiredRefunds", () => {
  it("sweeps claimable rows in updated_at order, skips active or pending rows, and honours limit", async () => {
    await reset();

    const b1 = await addCancelledBooking(observed.inrService.id);
    const oldest = await addPaymentRow(b1.id, {
      updatedAt: new Date(NOW.getTime() - 300_000),
    });

    const b2 = await addCancelledBooking(observed.inrService.id);
    const expiredLease = await addPaymentRow(b2.id, {
      refundClaimedAt: new Date(NOW.getTime() - 120_000),
      updatedAt: new Date(NOW.getTime() - 200_000),
    });

    const b3 = await addCancelledBooking(observed.inrService.id);
    const newest = await addPaymentRow(b3.id, {
      updatedAt: new Date(NOW.getTime() - 100_000),
    });

    const b4 = await addCancelledBooking(observed.inrService.id);
    await addPaymentRow(b4.id, {
      refundClaimedAt: new Date(NOW.getTime() - 10_000),
      updatedAt: new Date(NOW.getTime() - 400_000),
    });

    const b5 = await addCancelledBooking(observed.inrService.id);
    await addPaymentRow(b5.id, {
      providerRefundId: "rfnd_already_pending",
      updatedAt: new Date(NOW.getTime() - 500_000),
    });

    const script = createRazorpayScript();

    const firstPass = await sweepRequiredRefunds({
      now: NOW,
      limit: 2,
      transport: script.transport,
    });

    assert.equal(firstPass.attempted, 2);
    assert.equal(firstPass.refunded, 2);
    assert.deepEqual(
      firstPass.outcomes.map((item) => item.payment.paymentId),
      [oldest.id, expiredLease.id],
    );
    assert.equal(script.requests.length, 2);

    const secondPass = await sweepRequiredRefunds({
      now: NOW,
      transport: script.transport,
    });

    assert.equal(secondPass.attempted, 1);
    assert.equal(secondPass.refunded, 1);
    assert.equal(secondPass.outcomes[0].payment.paymentId, newest.id);
    assert.equal(script.requests.length, 3);
  });
});
