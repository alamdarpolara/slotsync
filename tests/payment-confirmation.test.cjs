"use strict";

// Confirmation is a transaction with a visible lock order: the idempotency row, the payment row,
// then the booking row. These cases check the committed ledger, not just the service's return value.

const assert = require("node:assert/strict");
const { after, beforeEach, describe, it } = require("node:test");
const { eq, sql } = require("drizzle-orm");

require("./support/load-typescript.cjs").install();
const {
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");
const { inFlight } = require("./support/in-flight.cjs");
const {
  confirmPayment,
  reconcileRefundWebhook,
} = require("@/services/payments/confirmation");

const NOW = new Date("2027-08-01T12:00:00.000Z");
const HOLD_UNTIL = new Date("2027-08-01T12:10:00.000Z");
const START = new Date("2027-08-10T09:00:00.000Z");
let service;
let serial = 0;

after(close);

beforeEach(async () => {
  await emptyEveryTable();
  await seedBusiness("Asia/Kolkata");
  service = await addService({
    name: "Confirmation fixture",
    durationMinutes: 60,
    price: 120000,
    currency: "INR",
  });
});

async function fixture({
  status = "pending",
  amount = 120000,
  currency = "INR",
  provider = "razorpay",
} = {}) {
  const index = serial++;
  const startsAt = new Date(START.getTime() + index * 3_600_000);
  const [booking] = await db
    .insert(schema.bookings)
    .values({
      serviceId: service.id,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 3_600_000),
      customerName: "Test Customer",
      customerEmail: "test@example.com",
      customerPhone: "+919876543210",
      status,
      holdExpiresAt: status === "pending" ? HOLD_UNTIL : null,
    })
    .returning();
  const [payment] = await db
    .insert(schema.payments)
    .values({
      bookingId: booking.id,
      provider,
      providerOrderId: `order_confirmation_${index}`,
      amount,
      currency,
      status: "created",
    })
    .returning();

  return { booking, payment };
}

function event(payment, overrides = {}) {
  return {
    provider: payment.provider,
    eventId: `event_${payment.id}`,
    eventType: "payment.captured",
    orderId: payment.providerOrderId,
    paymentId: `provider_payment_${payment.id}`,
    amount: payment.amount,
    currency: payment.currency,
    ...overrides,
  };
}

async function rows(table, id, column) {
  return db.select().from(table).where(eq(column, id));
}

async function warmPool() {
  await Promise.all([
    db.transaction((tx) => tx.execute(sql`select 1 as confirmation_warm_a`)),
    db.transaction((tx) => tx.execute(sql`select 1 as confirmation_warm_b`)),
  ]);
}

describe("payment confirmation transaction", () => {
  it("records a replay once and leaves the booking timestamp untouched", async () => {
    const { booking, payment } = await fixture();
    const delivery = event(payment, { eventId: "evt_replay_once" });

    assert.deepEqual(await confirmPayment(delivery, { now: NOW }), {
      status: "confirmed",
    });
    const [afterFirst] = await rows(
      schema.bookings,
      booking.id,
      schema.bookings.id,
    );
    const replay = await confirmPayment(delivery, {
      now: new Date(NOW.getTime() + 60_000),
    });
    const [afterReplay] = await rows(
      schema.bookings,
      booking.id,
      schema.bookings.id,
    );

    assert.deepEqual(replay, { status: "replay" });
    assert.equal(
      afterReplay.updatedAt.getTime(),
      afterFirst.updatedAt.getTime(),
    );
    assert.equal(
      (
        await rows(
          schema.webhookEvents,
          booking.id,
          schema.webhookEvents.bookingId,
        )
      ).length,
      1,
    );
    assert.equal(
      (await rows(schema.payments, booking.id, schema.payments.bookingId))
        .length,
      1,
    );
    assert.equal(afterReplay.status, "confirmed");
  });

  it("folds a lowercase provider currency against the stored char code", async () => {
    const { booking, payment } = await fixture({
      currency: "USD",
      provider: "stripe",
      amount: 4500,
    });

    assert.deepEqual(
      await confirmPayment(
        event(payment, { eventId: "evt_lowercase_usd", currency: "usd" }),
        { now: NOW },
      ),
      { status: "confirmed" },
    );
    const [confirmed] = await rows(
      schema.bookings,
      booking.id,
      schema.bookings.id,
    );
    assert.equal(confirmed.status, "confirmed");
  });

  it("serializes two different events on the payment row", async () => {
    const { booking, payment } = await fixture();
    const deliveries = [
      event(payment, { eventId: "evt_race_a", paymentId: "pay_race_a" }),
      event(payment, { eventId: "evt_race_b", paymentId: "pay_race_b" }),
    ];
    await warmPool();
    const race = await inFlight(
      deliveries.map(
        (delivery) => () => confirmPayment(delivery, { now: NOW }),
      ),
      { matching: /FOR UPDATE/i },
    );

    assert.equal(
      race.peakInFlight,
      2,
      "both transactions overlapped in PostgreSQL",
    );
    assert.equal(race.unattributed, 0);
    assert.deepEqual(race.results.map((result) => result.status).sort(), [
      "confirmed",
      "ignored",
    ]);
    const [confirmed] = await rows(
      schema.bookings,
      booking.id,
      schema.bookings.id,
    );
    const [captured] = await rows(
      schema.payments,
      booking.id,
      schema.payments.bookingId,
    );
    const events = await rows(
      schema.webhookEvents,
      booking.id,
      schema.webhookEvents.bookingId,
    );

    assert.equal(confirmed.status, "confirmed");
    assert.equal(captured.status, "captured");
    assert.equal(captured.refundRequired, false);
    assert.equal(events.length, 2);
    assert.equal(events.filter((row) => row.outcome === "confirmed").length, 1);
    assert.equal(
      race.results.filter((result) => result.status === "confirmed").length,
      1,
    );
  });

  it("records amount and currency mismatches without confirming", async () => {
    for (const [reason, overrides] of [
      ["amount_mismatch", { amount: 119999 }],
      // XYZ is a well-formed three-letter code but is not in the currency catalogue. It must be
      // rejected here because it differs from the stored service currency, not because it is unknown.
      ["currency_mismatch", { currency: "XYZ" }],
    ]) {
      await emptyEveryTable();
      await seedBusiness("Asia/Kolkata");
      service = await addService({
        name: "Mismatch fixture",
        durationMinutes: 60,
        price: 120000,
        currency: "INR",
      });
      const { booking, payment } = await fixture();
      const delivery = event(payment, {
        eventId: `evt_${reason}`,
        ...overrides,
      });

      assert.deepEqual(await confirmPayment(delivery, { now: NOW }), {
        status: "refused",
        reason,
      });
      const [stillPending] = await rows(
        schema.bookings,
        booking.id,
        schema.bookings.id,
      );
      const [unchanged] = await rows(
        schema.payments,
        booking.id,
        schema.payments.bookingId,
      );
      const [recorded] = await rows(
        schema.webhookEvents,
        booking.id,
        schema.webhookEvents.bookingId,
      );
      assert.equal(stillPending.status, "pending");
      assert.equal(unchanged.status, "created");
      assert.equal(recorded.outcome, "refused");
      assert.equal(recorded.refusal, reason);
    }
  });

  it("drops an unknown order without retaining a row in any table", async () => {
    const before = {
      bookings: (await db.select().from(schema.bookings)).length,
      payments: (await db.select().from(schema.payments)).length,
      events: (await db.select().from(schema.webhookEvents)).length,
    };
    const result = await confirmPayment(
      {
        provider: "razorpay",
        eventId: "evt_unknown_order",
        eventType: "payment.captured",
        orderId: "order_not_ours",
        paymentId: "pay_not_ours",
        amount: 1,
        currency: "INR",
      },
      { now: NOW },
    );

    assert.deepEqual(result, { status: "ignored", reason: "unknown_order" });
    assert.deepEqual(
      {
        bookings: (await db.select().from(schema.bookings)).length,
        payments: (await db.select().from(schema.payments)).length,
        events: (await db.select().from(schema.webhookEvents)).length,
      },
      before,
    );
  });

  it("captures a late payment on expired or cancelled bookings, leaves the slot free, and flags a refund", async () => {
    for (const endedStatus of ["expired", "cancelled"]) {
      const { booking, payment } = await fixture({ status: endedStatus });
      const firstEvent = event(payment, {
        eventId: `evt_late_${endedStatus}`,
        paymentId: `pay_late_${endedStatus}`,
      });

      assert.deepEqual(await confirmPayment(firstEvent, { now: NOW }), {
        status: "refund_required",
      });
      const [unchanged] = await rows(
        schema.bookings,
        booking.id,
        schema.bookings.id,
      );
      const [captured] = await rows(
        schema.payments,
        booking.id,
        schema.payments.bookingId,
      );
      const [recorded] = await rows(
        schema.webhookEvents,
        booking.id,
        schema.webhookEvents.bookingId,
      );

      assert.equal(unchanged.status, endedStatus);
      assert.equal(unchanged.holdExpiresAt, null);
      assert.equal(captured.status, "captured");
      assert.equal(captured.providerPaymentId, `pay_late_${endedStatus}`);
      assert.equal(captured.refundRequired, true);
      assert.equal(recorded.outcome, "refused");
      assert.equal(recorded.refusal, "booking_ended");

      // A second distinct capture event must not overwrite an already-captured or refunded row.
      const second = await confirmPayment(
        event(payment, {
          eventId: `evt_late_${endedStatus}_second`,
          paymentId: "pay_other_should_not_overwrite",
        }),
        { now: NOW },
      );

      assert.deepEqual(second, { status: "ignored", reason: "booking_ended" });
      const [stillCaptured] = await rows(
        schema.payments,
        booking.id,
        schema.payments.bookingId,
      );
      assert.equal(stillCaptured.providerPaymentId, `pay_late_${endedStatus}`);
    }
  });

  it("rolls back the event and all writes when a sentinel throws before commit", async () => {
    const { booking, payment } = await fixture();
    const sentinel = new Error("sentinel after event insert");

    await assert.rejects(
      confirmPayment(event(payment, { eventId: "evt_rollback" }), {
        now: NOW,
        beforeCommit() {
          throw sentinel;
        },
      }),
      (error) => error === sentinel,
    );
    const [unchanged] = await rows(
      schema.bookings,
      booking.id,
      schema.bookings.id,
    );
    const [unpaid] = await rows(
      schema.payments,
      booking.id,
      schema.payments.bookingId,
    );

    assert.equal(unchanged.status, "pending");
    assert.equal(unpaid.status, "created");
    assert.equal((await db.select().from(schema.webhookEvents)).length, 0);
  });
});

describe("refund webhook reconciliation", () => {
  it("settles pending and out-of-band dashboard refunds, cancels confirmed bookings, and ignores replays", async () => {
    const { booking: expiredBooking, payment: pendingPayment } = await fixture({
      status: "expired",
    });

    await db
      .update(schema.payments)
      .set({
        status: "captured",
        providerPaymentId: "pay_pending_refund",
        providerRefundId: "rfnd_pending_one",
        refundRequired: true,
      })
      .where(eq(schema.payments.id, pendingPayment.id));

    const settled = await reconcileRefundWebhook(
      {
        provider: "razorpay",
        eventId: "evt_refund_settled_one",
        eventType: "refund.processed",
        kind: "refunded",
        paymentId: "pay_pending_refund",
        refundId: "rfnd_pending_one",
        amount: pendingPayment.amount,
        currency: "INR",
      },
      { now: NOW },
    );

    assert.deepEqual(settled, { status: "refunded" });

    const [settledRow] = await rows(
      schema.payments,
      expiredBooking.id,
      schema.payments.bookingId,
    );
    const [stillExpired] = await rows(
      schema.bookings,
      expiredBooking.id,
      schema.bookings.id,
    );
    assert.equal(settledRow.status, "refunded");
    assert.equal(settledRow.refundRequired, false);
    assert.equal(settledRow.providerRefundId, "rfnd_pending_one");
    assert.equal(stillExpired.status, "expired");

    const replay = await reconcileRefundWebhook(
      {
        provider: "razorpay",
        eventId: "evt_refund_settled_one",
        eventType: "refund.processed",
        kind: "refunded",
        paymentId: "pay_pending_refund",
        refundId: "rfnd_pending_one",
        amount: pendingPayment.amount,
        currency: "INR",
      },
      { now: NOW },
    );

    assert.deepEqual(replay, { status: "replay" });

    // Out-of-band full refund from the Stripe Dashboard on a confirmed booking.
    const { booking: confirmedBooking, payment: confirmedPayment } =
      await fixture({
        status: "confirmed",
        provider: "stripe",
        currency: "USD",
        amount: 5000,
      });

    await db
      .update(schema.payments)
      .set({
        status: "captured",
        providerPaymentId: "pi_dashboard_one",
        refundRequired: false,
      })
      .where(eq(schema.payments.id, confirmedPayment.id));

    const dashboardSettled = await reconcileRefundWebhook(
      {
        provider: "stripe",
        eventId: "evt_stripe_dashboard_refund",
        eventType: "refund.created",
        kind: "refunded",
        paymentId: "pi_dashboard_one",
        refundId: "re_dashboard_one",
        amount: 5000,
        currency: "usd",
      },
      { now: NOW },
    );

    assert.deepEqual(dashboardSettled, { status: "refunded" });
    const [cancelledBooking] = await rows(
      schema.bookings,
      confirmedBooking.id,
      schema.bookings.id,
    );
    const [dashboardRow] = await rows(
      schema.payments,
      confirmedBooking.id,
      schema.payments.bookingId,
    );
    assert.equal(cancelledBooking.status, "cancelled");
    assert.equal(dashboardRow.status, "refunded");
    assert.equal(dashboardRow.refundRequired, false);
    assert.equal(dashboardRow.providerRefundId, "re_dashboard_one");
  });

  it("refuses partial-amount, wrong-currency, or mismatched-refund-id deliveries and drops unknown payments", async () => {
    const unknown = await reconcileRefundWebhook(
      {
        provider: "razorpay",
        eventId: "evt_unknown_pay",
        eventType: "refund.processed",
        kind: "refunded",
        paymentId: "pay_never_recorded",
        refundId: "rfnd_never_recorded",
        amount: 120000,
        currency: "INR",
      },
      { now: NOW },
    );

    assert.deepEqual(unknown, { status: "ignored", reason: "unknown_payment" });
    assert.equal((await db.select().from(schema.webhookEvents)).length, 0);

    const { booking, payment } = await fixture({ status: "cancelled" });

    await db
      .update(schema.payments)
      .set({
        status: "captured",
        providerPaymentId: "pay_guard_one",
        providerRefundId: "rfnd_expected_one",
        refundRequired: true,
      })
      .where(eq(schema.payments.id, payment.id));

    for (const [reason, overrides] of [
      ["amount_mismatch", { amount: 50000 }],
      ["currency_mismatch", { currency: "USD" }],
      ["refund_id_mismatch", { refundId: "rfnd_unexpected_two" }],
    ]) {
      const refused = await reconcileRefundWebhook(
        {
          provider: "razorpay",
          eventId: `evt_refused_${reason}`,
          eventType: "refund.processed",
          kind: "refunded",
          paymentId: "pay_guard_one",
          refundId: "rfnd_expected_one",
          amount: payment.amount,
          currency: "INR",
          ...overrides,
        },
        { now: NOW },
      );

      assert.deepEqual(refused, { status: "refused", reason });
    }

    const [unchanged] = await rows(
      schema.payments,
      booking.id,
      schema.payments.bookingId,
    );
    assert.equal(unchanged.status, "captured");
    assert.equal(unchanged.refundRequired, true);
    assert.equal(unchanged.providerRefundId, "rfnd_expected_one");
  });

  it("re-arms refund_required with incremented attempt on pending or bounced failures and ignores stale refund IDs", async () => {
    const { booking, payment } = await fixture({
      status: "cancelled",
      provider: "stripe",
      currency: "USD",
      amount: 7500,
    });

    // Settled ACH refund that bounces days later (`refund.failed`).
    await db
      .update(schema.payments)
      .set({
        status: "refunded",
        providerPaymentId: "pi_ach_bounce",
        providerRefundId: "re_ach_first",
        refundRequired: false,
        refundAttempt: 1,
      })
      .where(eq(schema.payments.id, payment.id));

    // A delayed failure for a different refund id must not revert `re_ach_first`.
    const stale = await reconcileRefundWebhook(
      {
        provider: "stripe",
        eventId: "evt_stale_other_refund",
        eventType: "refund.failed",
        kind: "refund_failed",
        paymentId: "pi_ach_bounce",
        refundId: "re_older_attempt",
        amount: 7500,
        currency: "USD",
      },
      { now: NOW },
    );

    assert.deepEqual(stale, { status: "ignored", reason: "stale_refund" });

    // Matching `re_ach_first` bounce reverts to captured + refund_required = true and increments attempt.
    const bounced = await reconcileRefundWebhook(
      {
        provider: "stripe",
        eventId: "evt_ach_bounced",
        eventType: "refund.failed",
        kind: "refund_failed",
        paymentId: "pi_ach_bounce",
        refundId: "re_ach_first",
        amount: 7500,
        currency: "USD",
      },
      { now: NOW },
    );

    assert.deepEqual(bounced, { status: "refund_failed" });
    const [rearmed] = await rows(
      schema.payments,
      booking.id,
      schema.payments.bookingId,
    );
    assert.equal(rearmed.status, "captured");
    assert.equal(rearmed.refundRequired, true);
    assert.equal(rearmed.providerRefundId, null);
    assert.equal(rearmed.refundClaimedAt, null);
    assert.equal(rearmed.refundAttempt, 2);
  });
});
