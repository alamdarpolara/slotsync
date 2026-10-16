"use strict";

const assert = require("node:assert/strict");
const { after, before, beforeEach, describe, it } = require("node:test");
const { eq, sql } = require("drizzle-orm");

require("./support/load-typescript.cjs").install();

// Required before harness so env memoisation sees synthetic Razorpay credentials for refund sweeps.
const { createRazorpayScript } = require("./support/razorpay-provider.cjs");

const {
  STUCK_CREATED_PAYMENT_AGE_MS,
  UNPROCESSED_WEBHOOK_AGE_MS,
} = require("@/config/jobs");
const {
  sweepStuckCreatedPayments,
  sweepWebhookRetries,
} = require("@/services/payments/reconciliation");
const {
  addBooking,
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");

const MINUTE_MS = 60_000;

describe("stuck-created payment reconciliation and webhook/refund retry sweeps", () => {
  let service;
  let seq = 0;

  before(async () => {
    await emptyEveryTable();
    await seedBusiness("Asia/Kolkata", 30);
    service = await addService({
      name: "Reconciliation Service",
      durationMinutes: 30,
      price: 70000,
      currency: "INR",
    });
  });

  beforeEach(async () => {
    await db.delete(schema.payments);
    await db.delete(schema.reminders);
    await db.delete(schema.webhookEvents);
    await db.delete(schema.bookings);
  });

  after(async () => {
    await emptyEveryTable();
    await close();
  });

  async function makeBooking({ status, holdExpiresAt }) {
    seq += 1;
    const startsAt = new Date(
      Date.UTC(2028, 4, 10, 6, 0, 0) + seq * 60 * MINUTE_MS,
    );
    const endsAt = new Date(startsAt.getTime() + 30 * MINUTE_MS);
    return addBooking({
      serviceId: service.id,
      startsAt,
      endsAt,
      status,
      ...(holdExpiresAt ? { holdExpiresAt } : {}),
      customer: {
        name: "Secret Customer Name",
        email: "secret.customer@example.com",
        phone: "+919876543210",
      },
    });
  }

  it("flags stuck created payments >=30m old on ended holds, honours the 30m Checkout floor, and NEVER confirms bookings", async () => {
    const now = new Date("2028-05-01T12:00:00.000Z");

    // 1. Expired hold + unpaid provider order >= 30m old -> hold_ended_order_unpaid.
    const expiredBooking = await makeBooking({ status: "expired" });
    const [unpaidOrder] = await db
      .insert(schema.payments)
      .values({
        bookingId: expiredBooking.id,
        provider: "razorpay",
        providerOrderId: "order_stuck_unpaid_1",
        amount: service.price,
        currency: service.currency,
        status: "created",
        createdAt: new Date(now.getTime() - STUCK_CREATED_PAYMENT_AGE_MS),
      })
      .returning();

    // 2. Cancelled hold + unclaimed payment (provider_order_id IS NULL) > 30m old -> hold_ended_order_unclaimed.
    const cancelledBooking = await makeBooking({ status: "cancelled" });
    const [unclaimedOrder] = await db
      .insert(schema.payments)
      .values({
        bookingId: cancelledBooking.id,
        provider: "stripe",
        providerOrderId: null,
        amount: service.price,
        currency: service.currency,
        status: "created",
        createdAt: new Date(
          now.getTime() - STUCK_CREATED_PAYMENT_AGE_MS - 5 * MINUTE_MS,
        ),
      })
      .returning();

    // 3. Pending hold whose hold_expires_at has already passed + created_at >= 30m old -> also flagged.
    const lapsedPending = await makeBooking({
      status: "pending",
      holdExpiresAt: new Date(now.getTime() - 20 * MINUTE_MS),
    });
    const [lapsedPayment] = await db
      .insert(schema.payments)
      .values({
        bookingId: lapsedPending.id,
        provider: "stripe",
        providerOrderId: "cs_test_lapsed_1",
        amount: service.price,
        currency: service.currency,
        status: "created",
        createdAt: new Date(now.getTime() - STUCK_CREATED_PAYMENT_AGE_MS),
      })
      .returning();

    // 4. Expired 10m hold whose Checkout Session is only 29m59s old -> MUST NOT be flagged yet!
    const withinCheckoutFloor = await makeBooking({ status: "expired" });
    const [youngPayment] = await db
      .insert(schema.payments)
      .values({
        bookingId: withinCheckoutFloor.id,
        provider: "stripe",
        providerOrderId: "cs_test_young_1",
        amount: service.price,
        currency: service.currency,
        status: "created",
        createdAt: new Date(
          now.getTime() - (STUCK_CREATED_PAYMENT_AGE_MS - 1_000),
        ),
      })
      .returning();

    // 5. Still-live pending hold -> MUST NOT be flagged.
    const livePending = await makeBooking({
      status: "pending",
      holdExpiresAt: new Date(now.getTime() + 5 * MINUTE_MS),
    });
    await db.insert(schema.payments).values({
      bookingId: livePending.id,
      provider: "razorpay",
      providerOrderId: "order_live_hold_1",
      amount: service.price,
      currency: service.currency,
      status: "created",
      createdAt: new Date(now.getTime() - 60 * MINUTE_MS),
    });

    const attentionEvents = [];
    const summary = await sweepStuckCreatedPayments({
      now,
      onAttention: (entry) => attentionEvents.push(entry),
    });

    assert.equal(summary.flaggedCount, 3);
    assert.equal(summary.unpaidOrderCount, 2);
    assert.equal(summary.unclaimedOrderCount, 1);
    assert.equal(attentionEvents.length, 3);

    // Zero PII in attention records.
    const serialized = JSON.stringify(attentionEvents);
    assert.ok(!serialized.includes("Secret Customer Name"));
    assert.ok(!serialized.includes("secret.customer@example.com"));
    assert.ok(!serialized.includes("+919876543210"));

    // Verify DB rows: flagged rows keep status='created', bookings NEVER become 'confirmed', zero reminders!
    const [afterUnpaid] = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.id, unpaidOrder.id));
    assert.equal(afterUnpaid.status, "created");
    assert.equal(afterUnpaid.attentionReason, "hold_ended_order_unpaid");
    assert.equal(
      afterUnpaid.attentionFlaggedAt?.toISOString(),
      now.toISOString(),
    );

    const [afterUnclaimed] = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.id, unclaimedOrder.id));
    assert.equal(afterUnclaimed.status, "created");
    assert.equal(afterUnclaimed.attentionReason, "hold_ended_order_unclaimed");

    const [afterLapsed] = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.id, lapsedPayment.id));
    assert.equal(afterLapsed.attentionReason, "hold_ended_order_unpaid");

    const [afterYoung] = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.id, youngPayment.id));
    assert.equal(afterYoung.attentionFlaggedAt, null);

    const allBookings = await db.select().from(schema.bookings);
    assert.ok(allBookings.every((b) => b.status !== "confirmed"));
    assert.equal((await db.select().from(schema.reminders)).length, 0);

    // Second immediate run is a 0-write no-op.
    const secondPass = await sweepStuckCreatedPayments({ now });
    assert.equal(secondPass.flaggedCount, 0);
  });

  it("prevents duplicate flagging under concurrent SKIP LOCKED reconciliation sweeps", async () => {
    await Promise.all(
      Array.from({ length: 4 }, (_, i) =>
        db.transaction((tx) => tx.execute(sql.raw(`select ${i + 1}`))),
      ),
    );

    const now = new Date("2028-05-02T12:00:00.000Z");
    for (let i = 0; i < 4; i += 1) {
      const b = await makeBooking({ status: "expired" });
      await db.insert(schema.payments).values({
        bookingId: b.id,
        provider: "razorpay",
        providerOrderId: `order_conc_recon_${i}`,
        amount: service.price,
        currency: service.currency,
        status: "created",
        createdAt: new Date(
          now.getTime() - STUCK_CREATED_PAYMENT_AGE_MS - i * 1_000,
        ),
      });
    }

    const [runA, runB] = await Promise.all([
      sweepStuckCreatedPayments({ now }),
      sweepStuckCreatedPayments({ now }),
    ]);

    assert.equal(runA.flaggedCount + runB.flaggedCount, 4);
    const seenIds = [
      ...runA.flagged.map((f) => f.paymentId),
      ...runB.flagged.map((f) => f.paymentId),
    ];
    assert.equal(new Set(seenIds).size, 4);
  });

  it("retries required refunds and retires stranded unprocessed webhook_events rows without touching recent ones", async () => {
    const now = new Date("2028-05-03T12:00:00.000Z");

    // Seed a cancelled booking with captured + refund_required=true payment.
    const cancelled = await makeBooking({ status: "cancelled" });
    const [refundable] = await db
      .insert(schema.payments)
      .values({
        bookingId: cancelled.id,
        provider: "razorpay",
        providerOrderId: "order_retry_refund_1",
        providerPaymentId: "pay_retry_refund_1",
        amount: service.price,
        currency: service.currency,
        status: "captured",
        refundRequired: true,
      })
      .returning();

    // Seed one stranded unprocessed webhook (>=60s old) and one fresh (<60s old) unprocessed webhook.
    const [strandedWebhook] = await db
      .insert(schema.webhookEvents)
      .values({
        provider: "razorpay",
        providerEventId: "evt_stranded_old_1",
        eventType: "payment.captured",
        outcome: "ignored",
        processedAt: null,
        createdAt: new Date(now.getTime() - UNPROCESSED_WEBHOOK_AGE_MS),
      })
      .returning();

    const [freshWebhook] = await db
      .insert(schema.webhookEvents)
      .values({
        provider: "razorpay",
        providerEventId: "evt_fresh_inflight_1",
        eventType: "payment.captured",
        outcome: "ignored",
        processedAt: null,
        createdAt: new Date(
          now.getTime() - (UNPROCESSED_WEBHOOK_AGE_MS - 1_000),
        ),
      })
      .returning();

    const script = createRazorpayScript();
    const flaggedWebhooks = [];

    const firstSweep = await sweepWebhookRetries({
      now,
      transport: script.transport,
      onStrandedWebhook: (entry) => flaggedWebhooks.push(entry),
    });

    assert.equal(firstSweep.refunds.attempted, 1);
    assert.equal(firstSweep.refunds.refunded, 1);
    assert.equal(firstSweep.strandedWebhooksFlagged, 1);
    assert.equal(flaggedWebhooks.length, 1);
    assert.equal(flaggedWebhooks[0].webhookEventId, strandedWebhook.id);

    const [settledPayment] = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.id, refundable.id));
    assert.equal(settledPayment.status, "refunded");
    assert.equal(settledPayment.refundRequired, false);

    const [retiredWebhook] = await db
      .select()
      .from(schema.webhookEvents)
      .where(eq(schema.webhookEvents.id, strandedWebhook.id));
    assert.equal(retiredWebhook.outcome, "refused");
    assert.equal(retiredWebhook.refusal, "unprocessed_stranded");
    assert.equal(retiredWebhook.processedAt?.toISOString(), now.toISOString());

    const [untouchedFresh] = await db
      .select()
      .from(schema.webhookEvents)
      .where(eq(schema.webhookEvents.id, freshWebhook.id));
    assert.equal(untouchedFresh.processedAt, null);

    // Second pass is an idempotent no-op.
    const secondSweep = await sweepWebhookRetries({
      now,
      transport: script.transport,
    });
    assert.equal(secondSweep.refunds.attempted, 0);
    assert.equal(secondSweep.strandedWebhooksFlagged, 0);
  });
});
