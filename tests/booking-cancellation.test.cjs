"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { after, before, beforeEach, describe, it } = require("node:test");
const { eq } = require("drizzle-orm");

require("./support/load-typescript.cjs").install();

// Provider scripts must be required before the DB harness so env memoisation sees both fake credential sets.
const { createRazorpayScript } = require("./support/razorpay-provider.cjs");
const { createStripeScript } = require("./support/stripe-provider.cjs");

const {
  OWNER_AREA_PATH,
  addService,
  availabilityActions,
  bookingActions,
  bookingsService,
  clearRevalidated,
  close,
  db,
  emptyEveryTable,
  revalidated,
  schema,
  seedBusiness,
  signInAs,
} = require("./support/harness.cjs");
const { inFlight } = require("./support/in-flight.cjs");

const { holdSlot } = require("@/services/hold");
const { reconcileRefundWebhook } = require("@/services/payments/confirmation");
const { readPaymentReturn } = require("@/services/payments/return");
const { readForm, readJson } = require("@/services/payments/transport");

const KOLKATA = "Asia/Kolkata";
const NOW = new Date("2027-06-21T02:00:00.000Z");
// 2027-06-21 is a Monday; 09:00 Asia/Kolkata is 03:30 UTC.
const MONDAY_0900_IST = new Date("2027-06-21T03:30:00.000Z");
const MONDAY_1000_IST = new Date("2027-06-21T04:30:00.000Z");

const CUSTOMER = {
  name: "Nandini Rao",
  email: "nandini.rao@example.com",
  phone: "+919876501234",
};

const isSignInRedirect = (error) =>
  String(error?.digest ?? "").startsWith("NEXT_REDIRECT") &&
  String(error?.digest ?? "").includes("/sign-in");

let inrService;
let usdService;
let serial = 0;

async function scripted(provider, run) {
  const script =
    provider === "stripe" ? createStripeScript() : createRazorpayScript();
  const calls = [];
  const original = globalThis.fetch;

  globalThis.fetch = async (url, init = {}) => {
    const request = {
      url: String(url),
      method: init.method ?? "GET",
      headers: init.headers ?? {},
      body: typeof init.body === "string" ? init.body : "",
    };

    calls.push(request);

    const answer = await script.transport(request);

    return new Response(answer.body, { status: answer.status });
  };

  try {
    return await run({ script, calls });
  } finally {
    globalThis.fetch = original;
  }
}

async function seedConfirmedWithPayment({
  provider = "razorpay",
  startsAt,
  endsAt,
  amount = 120000,
} = {}) {
  serial += 1;
  const slotStart =
    startsAt ??
    new Date(
      Date.UTC(2027, 6, 1 + Math.floor(serial / 8), 4 + (serial % 8), 0),
    );
  const slotEnd = endsAt ?? new Date(slotStart.getTime() + 3_600_000);
  const service = provider === "stripe" ? usdService : inrService;
  const currency = provider === "stripe" ? "USD" : "INR";

  const [booking] = await db
    .insert(schema.bookings)
    .values({
      serviceId: service.id,
      startsAt: slotStart,
      endsAt: slotEnd,
      status: "confirmed",
      holdExpiresAt: null,
      customerName: CUSTOMER.name,
      customerEmail: CUSTOMER.email,
      customerPhone: CUSTOMER.phone,
    })
    .returning();

  const [payment] = await db
    .insert(schema.payments)
    .values({
      bookingId: booking.id,
      provider,
      providerOrderId:
        provider === "stripe"
          ? `cs_cancel_${serial}`
          : `order_cancel_${serial}`,
      providerPaymentId:
        provider === "stripe" ? `pi_cancel_${serial}` : `pay_cancel_${serial}`,
      amount,
      currency,
      status: "captured",
      refundRequired: false,
      updatedAt: NOW,
    })
    .returning();

  return { booking, payment };
}

async function bookingById(id) {
  const [row] = await db
    .select()
    .from(schema.bookings)
    .where(eq(schema.bookings.id, id));

  return row;
}

async function paymentById(id) {
  const [row] = await db
    .select()
    .from(schema.payments)
    .where(eq(schema.payments.id, id));

  return row;
}

before(async () => {
  await emptyEveryTable();
  await seedBusiness(KOLKATA, 30);
  signInAs("owner");

  const hours = await availabilityActions.updateWeeklyHours([
    { weekday: 1, hours: { opens: "09:00", closes: "12:00" } },
  ]);
  assert.equal(hours.status, "ok");

  inrService = await addService({
    name: "Consultation INR",
    durationMinutes: 60,
    bufferMinutes: 0,
    price: 120000,
    currency: "INR",
  });
  usdService = await addService({
    name: "Consultation USD",
    durationMinutes: 60,
    bufferMinutes: 0,
    price: 5000,
    currency: "USD",
  });
});

beforeEach(async () => {
  await db.delete(schema.payments);
  await db.delete(schema.reminders);
  await db.delete(schema.webhookEvents);
  await db.delete(schema.bookings);
  signInAs("owner");
  clearRevalidated();
});

after(async () => {
  await emptyEveryTable();
  await close();
});

describe("confirmed-booking cancellation and slot release", () => {
  it("cancels a confirmed booking, frees its slot immediately, settles the refund without PII, and updates /book/return", async () => {
    const { booking, payment } = await seedConfirmedWithPayment({
      provider: "razorpay",
      startsAt: MONDAY_0900_IST,
      endsAt: MONDAY_1000_IST,
    });

    const blockedBefore = await holdSlot(
      {
        serviceId: inrService.id,
        startsAt: MONDAY_0900_IST,
        holdToken: randomUUID(),
      },
      { now: NOW },
    );
    assert.equal(blockedBefore.status, "refused");
    assert.deepEqual(await readPaymentReturn(booking.id), {
      state: "confirmed",
    });

    clearRevalidated();

    await scripted("razorpay", async ({ calls }) => {
      const outcome = await bookingActions.cancelBooking({
        bookingId: booking.id,
      });

      assert.equal(outcome.status, "ok");
      assert.equal(outcome.data.bookingId, booking.id);
      assert.equal(outcome.data.bookingStatus, "cancelled");
      assert.equal(outcome.data.alreadyCancelled, false);
      assert.equal(outcome.data.refund.status, "refunded");
      assert.match(outcome.data.refund.payment.providerRefundId, /^rfnd_/);

      assert.equal(calls.length, 1);
      assert.equal(
        calls[0].url,
        `https://api.razorpay.com/v1/payments/${payment.providerPaymentId}/refund`,
      );
      const wireBody = readJson(calls[0].body);
      assert.deepEqual(wireBody, {
        amount: 120000,
        receipt: `${payment.id}:1`,
        notes: { booking_id: booking.id },
      });
      assert.ok(!calls[0].body.includes(CUSTOMER.name));
      assert.ok(!calls[0].body.includes(CUSTOMER.email));
      assert.ok(!calls[0].body.includes(CUSTOMER.phone));
    });

    assert.deepEqual(revalidated, [OWNER_AREA_PATH]);

    const storedBooking = await bookingById(booking.id);
    const storedPayment = await paymentById(payment.id);
    assert.equal(storedBooking.status, "cancelled");
    assert.equal(storedBooking.holdExpiresAt, null);
    assert.equal(storedPayment.status, "refunded");
    assert.equal(storedPayment.refundRequired, false);
    assert.ok(storedPayment.providerRefundId !== null);

    assert.deepEqual(await readPaymentReturn(booking.id), {
      state: "refunded",
    });

    const heldAfter = await holdSlot(
      {
        serviceId: inrService.id,
        startsAt: MONDAY_0900_IST,
        holdToken: randomUUID(),
      },
      { now: NOW },
    );
    assert.equal(heldAfter.status, "held");
  });
});

describe("lock ordering and concurrent webhook/cancel serialization", () => {
  it("locks payments before bookings inside the cancellation transaction", async () => {
    const { booking } = await seedConfirmedWithPayment({
      provider: "stripe",
      amount: 5000,
    });
    const script = createStripeScript();
    script.expectRefundCurrency("USD");

    const run = await inFlight([
      () =>
        bookingsService.cancelConfirmedBooking(
          { bookingId: booking.id },
          { now: NOW, transport: script.transport },
        ),
    ]);

    assert.equal(run.results[0].ok, true);

    const texts = run.statements
      .filter((entry) => entry.index === 0)
      .map((entry) => entry.text.toLowerCase());

    const paymentLockIndex = texts.findIndex(
      (sqlText) =>
        sqlText.includes('from "payments"') && sqlText.includes("for update"),
    );
    const bookingLockIndex = texts.findIndex(
      (sqlText) =>
        sqlText.includes('from "bookings"') && sqlText.includes("for update"),
    );

    assert.ok(
      paymentLockIndex >= 0,
      `expected payments lock in: ${texts.join(" | ")}`,
    );
    assert.ok(
      bookingLockIndex >= 0,
      `expected bookings lock in: ${texts.join(" | ")}`,
    );
    assert.ok(
      paymentLockIndex < bookingLockIndex,
      `expected payments lock (${paymentLockIndex}) before bookings lock (${bookingLockIndex})`,
    );
  });

  it("serializes concurrent cancelConfirmedBooking and refund webhooks with zero deadlocks", async () => {
    const pairs = [];
    for (let index = 0; index < 6; index += 1) {
      pairs.push(
        await seedConfirmedWithPayment({ provider: "stripe", amount: 5000 }),
      );
    }

    const script = createStripeScript();
    script.expectRefundCurrency("USD");
    const tasks = [];

    for (const [index, { booking, payment }] of pairs.entries()) {
      tasks.push(() =>
        bookingsService.cancelConfirmedBooking(
          { bookingId: booking.id },
          { now: NOW, transport: script.transport },
        ),
      );
      tasks.push(() =>
        reconcileRefundWebhook(
          {
            provider: "stripe",
            kind: "refunded",
            eventId: `evt_race_refund_${index}`,
            eventType: "refund.updated",
            paymentId: payment.providerPaymentId,
            refundId: `re_webhook_race_${index}`,
            amount: payment.amount,
            currency: payment.currency,
          },
          { now: NOW },
        ),
      );
    }

    const run = await inFlight(tasks);
    assert.ok(
      run.peakInFlight >= 2,
      `expected concurrent execution, saw ${run.peakInFlight}`,
    );

    for (const { booking, payment } of pairs) {
      const storedBooking = await bookingById(booking.id);
      const storedPayment = await paymentById(payment.id);
      assert.equal(storedBooking.status, "cancelled");
      assert.equal(storedPayment.status, "refunded");
      assert.equal(storedPayment.refundRequired, false);
      assert.ok(storedPayment.providerRefundId !== null);
    }
  });

  it("serializes two concurrent cancelConfirmedBooking calls on the same booking and sends one refund", async () => {
    const { booking, payment } = await seedConfirmedWithPayment({
      provider: "stripe",
      amount: 5000,
    });
    const script = createStripeScript();
    script.expectRefundCurrency("USD");

    const run = await inFlight([
      () =>
        bookingsService.cancelConfirmedBooking(
          { bookingId: booking.id },
          { now: NOW, transport: script.transport },
        ),
      () =>
        bookingsService.cancelConfirmedBooking(
          { bookingId: booking.id },
          { now: NOW, transport: script.transport },
        ),
    ]);

    assert.ok(run.peakInFlight >= 2);
    assert.equal(run.results[0].ok, true);
    assert.equal(run.results[1].ok, true);

    const flags = run.results
      .map((entry) => entry.data.alreadyCancelled)
      .sort();
    assert.deepEqual(flags, [false, true]);
    assert.equal(script.requests.length, 1);

    const storedPayment = await paymentById(payment.id);
    assert.equal(storedPayment.status, "refunded");
    assert.equal(storedPayment.refundRequired, false);
  });
});

describe("owner authorization and input/state validation", () => {
  it("rejects signed-out and non-owner callers without mutating rows, calling a provider, or revalidating", async () => {
    const { booking, payment } = await seedConfirmedWithPayment({
      provider: "razorpay",
    });

    await scripted("razorpay", async ({ calls }) => {
      signInAs("signed-out");
      await assert.rejects(
        () => bookingActions.cancelBooking({ bookingId: booking.id }),
        isSignInRedirect,
      );
      await assert.rejects(
        () => bookingActions.retryBookingRefund({ bookingId: booking.id }),
        isSignInRedirect,
      );

      signInAs("stranger");
      assert.deepEqual(
        await bookingActions.cancelBooking({ bookingId: booking.id }),
        { status: "denied" },
      );
      assert.deepEqual(
        await bookingActions.retryBookingRefund({ bookingId: booking.id }),
        { status: "denied" },
      );

      assert.equal(calls.length, 0);
    });

    assert.deepEqual(revalidated, []);
    assert.equal((await bookingById(booking.id)).status, "confirmed");
    assert.equal((await paymentById(payment.id)).status, "captured");
    assert.equal((await paymentById(payment.id)).refundRequired, false);
  });

  it("refuses malformed ids, absent bookings, non-confirmed holds, and retry on bookings without a required refund", async () => {
    const [pendingHold] = await db
      .insert(schema.bookings)
      .values({
        serviceId: inrService.id,
        startsAt: MONDAY_0900_IST,
        endsAt: MONDAY_1000_IST,
        status: "pending",
        holdExpiresAt: new Date(NOW.getTime() + 600_000),
      })
      .returning();

    const { booking: activeConfirmed } = await seedConfirmedWithPayment({
      provider: "razorpay",
    });

    await scripted("razorpay", async ({ calls }) => {
      const badShape = await bookingActions.cancelBooking({
        bookingId: "not-a-uuid",
      });
      assert.equal(badShape.status, "invalid");
      assert.equal(badShape.issues[0].path, "bookingId");

      const absent = await bookingActions.cancelBooking({
        bookingId: "00000000-0000-4000-8000-000000000099",
      });
      assert.equal(absent.status, "invalid");
      assert.equal(absent.issues[0].code, "not_found");

      const pendingResult = await bookingActions.cancelBooking({
        bookingId: pendingHold.id,
      });
      assert.equal(pendingResult.status, "invalid");
      assert.equal(pendingResult.issues[0].code, "booking_not_confirmed");

      const retryActive = await bookingActions.retryBookingRefund({
        bookingId: activeConfirmed.id,
      });
      assert.equal(retryActive.status, "invalid");
      assert.equal(retryActive.issues[0].code, "refund_not_required");

      assert.equal(calls.length, 0);
    });

    assert.deepEqual(revalidated, []);
    assert.equal((await bookingById(pendingHold.id)).status, "pending");
    assert.equal((await bookingById(activeConfirmed.id)).status, "confirmed");
  });
});

describe("idempotency and transient provider recovery", () => {
  it("treats repeated cancelBooking and retryBookingRefund calls on a settled refund as no-ops", async () => {
    const { booking } = await seedConfirmedWithPayment({
      provider: "stripe",
      amount: 5000,
    });

    await scripted("stripe", async ({ script, calls }) => {
      script.expectRefundCurrency("USD");
      const first = await bookingActions.cancelBooking({
        bookingId: booking.id,
      });
      assert.equal(first.status, "ok");
      assert.equal(first.data.alreadyCancelled, false);
      assert.equal(first.data.refund.status, "refunded");
      assert.equal(calls.length, 1);

      const second = await bookingActions.cancelBooking({
        bookingId: booking.id,
      });
      assert.equal(second.status, "ok");
      assert.equal(second.data.alreadyCancelled, true);
      assert.equal(second.data.refund.status, "already_refunded");
      assert.equal(calls.length, 1);

      const retried = await bookingActions.retryBookingRefund({
        bookingId: booking.id,
      });
      assert.equal(retried.status, "ok");
      assert.equal(retried.data.refund.status, "already_refunded");
      assert.equal(calls.length, 1);
    });
  });

  it("persists cancellation and refund_required across a Stripe 503 and recovers on retryBookingRefund with the same Idempotency-Key", async () => {
    const { booking, payment } = await seedConfirmedWithPayment({
      provider: "stripe",
      startsAt: MONDAY_0900_IST,
      endsAt: MONDAY_1000_IST,
      amount: 5000,
    });

    let firstKey;

    await scripted("stripe", async ({ script, calls }) => {
      script.expectRefundCurrency("USD");
      script.failWith({ reason: "unavailable", message: "503" });

      const cancelled = await bookingActions.cancelBooking({
        bookingId: booking.id,
      });
      assert.equal(cancelled.status, "ok");
      assert.equal(cancelled.data.bookingStatus, "cancelled");
      assert.equal(cancelled.data.refund.status, "failed");
      assert.equal(cancelled.data.refund.reason, "unavailable");

      assert.equal(calls.length, 1);
      firstKey =
        calls[0].headers["Idempotency-Key"] ??
        calls[0].headers["idempotency-key"];
      assert.equal(firstKey, `${payment.id}:1`);
      assert.deepEqual(readForm(calls[0].body), {
        payment_intent: payment.providerPaymentId,
        amount: "5000",
        "metadata[booking_id]": booking.id,
      });

      // Slot is freed and /book/return is honest even while the provider is down.
      assert.equal((await bookingById(booking.id)).status, "cancelled");
      const midPayment = await paymentById(payment.id);
      assert.equal(midPayment.status, "captured");
      assert.equal(midPayment.refundRequired, true);
      assert.equal(midPayment.refundClaimedAt, null);
      assert.equal(midPayment.refundAttempt, 1);
      assert.deepEqual(await readPaymentReturn(booking.id), {
        state: "refund_required",
      });

      const heldByNextVisitor = await holdSlot(
        {
          serviceId: inrService.id,
          startsAt: MONDAY_0900_IST,
          holdToken: randomUUID(),
        },
        { now: NOW },
      );
      assert.equal(heldByNextVisitor.status, "held");
    });

    // Provider recovers; retryBookingRefund reuses the exact same Idempotency-Key and settles.
    clearRevalidated();
    await scripted("stripe", async ({ script, calls }) => {
      script.expectRefundCurrency("USD");
      const recovered = await bookingActions.retryBookingRefund({
        bookingId: booking.id,
      });
      assert.equal(recovered.status, "ok");
      assert.equal(recovered.data.refund.status, "refunded");
      assert.equal(calls.length, 1);
      const secondKey =
        calls[0].headers["Idempotency-Key"] ??
        calls[0].headers["idempotency-key"];
      assert.equal(secondKey, firstKey);
      assert.deepEqual(revalidated, [OWNER_AREA_PATH]);
    });

    const settled = await paymentById(payment.id);
    assert.equal(settled.status, "refunded");
    assert.equal(settled.refundRequired, false);
    assert.ok(settled.providerRefundId !== null);
    assert.deepEqual(await readPaymentReturn(booking.id), {
      state: "refunded",
    });
  });

  it("increments refund_attempt after an explicit Razorpay refusal so retryBookingRefund succeeds with a fresh receipt", async () => {
    const { booking, payment } = await seedConfirmedWithPayment({
      provider: "razorpay",
      amount: 120000,
    });

    await scripted("razorpay", async ({ script, calls }) => {
      script.script("refused");

      const cancelled = await bookingActions.cancelBooking({
        bookingId: booking.id,
      });
      assert.equal(cancelled.status, "ok");
      assert.equal(cancelled.data.refund.status, "failed");
      assert.equal(cancelled.data.refund.reason, "refused");
      assert.equal(readJson(calls[0].body).receipt, `${payment.id}:1`);
    });

    const afterRefusal = await paymentById(payment.id);
    assert.equal(afterRefusal.refundAttempt, 2);
    assert.equal(afterRefusal.refundRequired, true);

    await scripted("razorpay", async ({ calls }) => {
      const retried = await bookingActions.retryBookingRefund({
        bookingId: booking.id,
      });
      assert.equal(retried.status, "ok");
      assert.equal(retried.data.refund.status, "refunded");
      assert.equal(readJson(calls[0].body).receipt, `${payment.id}:2`);
    });
  });
});
