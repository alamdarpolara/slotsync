"use strict";

const assert = require("node:assert/strict");
const { readdirSync } = require("node:fs");
const { join } = require("node:path");
const { after, before, beforeEach, describe, it } = require("node:test");
const { eq } = require("drizzle-orm");

require("./support/load-typescript.cjs").install();

const {
  HOLD_EXPIRY_SWEEP_INTERVAL_MS,
  HOLD_SWEEP_ADVISORY_LOCK_KEY,
  HOLD_SWEEP_ADVISORY_LOCK_NAMESPACE,
  JOBS_SWEEP_BATCH_LIMIT,
  PAYMENT_RECONCILIATION_SWEEP_INTERVAL_MS,
  REMINDER_DISPATCH_SWEEP_INTERVAL_MS,
  STUCK_CREATED_PAYMENT_AGE_MS,
  UNPROCESSED_WEBHOOK_AGE_MS,
  WEBHOOK_REFUND_SWEEP_INTERVAL_MS,
} = require("@/config/jobs");
const { STRIPE_SESSION_EXPIRY_SECONDS } = require("@/config/payments");
const { failPaymentClaim } = require("@/db/queries/payments");
const { confirmPayment } = require("@/services/payments/confirmation");
const {
  addBooking,
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");
const { readSource } = require("./support/sources.cjs");

const ROOT = join(__dirname, "..");

function pgCodeOf(error) {
  return error?.cause?.code ?? error?.code ?? null;
}

function pgConstraintOf(error) {
  return error?.cause?.constraint ?? error?.constraint ?? null;
}

describe("scheduled jobs config and migration 0016 on payments", () => {
  let service;

  before(async () => {
    await emptyEveryTable();
    await seedBusiness("Asia/Kolkata", 30);
    service = await addService({
      name: "Jobs Schema Service",
      durationMinutes: 30,
      price: 55000,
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

  it("pins sweep intervals, batch limit, advisory lock keys, and 30-minute Checkout floor in src/config/jobs.ts", () => {
    assert.equal(HOLD_EXPIRY_SWEEP_INTERVAL_MS, 60_000);
    assert.equal(REMINDER_DISPATCH_SWEEP_INTERVAL_MS, 60_000);
    assert.equal(WEBHOOK_REFUND_SWEEP_INTERVAL_MS, 60_000);
    assert.equal(PAYMENT_RECONCILIATION_SWEEP_INTERVAL_MS, 300_000);
    assert.equal(
      STUCK_CREATED_PAYMENT_AGE_MS,
      STRIPE_SESSION_EXPIRY_SECONDS * 1_000,
    );
    assert.equal(UNPROCESSED_WEBHOOK_AGE_MS, 60_000);
    assert.equal(JOBS_SWEEP_BATCH_LIMIT, 50);
    assert.equal(HOLD_SWEEP_ADVISORY_LOCK_NAMESPACE, 710_401);
    assert.equal(HOLD_SWEEP_ADVISORY_LOCK_KEY, 1);

    const source = readSource(join(ROOT, "src/config/jobs.ts"));
    assert.ok(
      source.includes("export const STUCK_CREATED_PAYMENT_AGE_MS = 1_800_000;"),
    );
    assert.ok(source.includes("export const JOBS_SWEEP_BATCH_LIMIT = 50;"));
  });

  it("adds migration 0016 without rewriting 0014 or 0015 and enforces payments_attention_invariant in PostgreSQL", async () => {
    const files = readdirSync(join(ROOT, "drizzle"))
      .filter((name) => name.endsWith(".sql"))
      .sort();

    assert.equal(files[14], "0014_awesome_surge.sql");
    assert.equal(files[15], "0015_funny_serpent_society.sql");
    assert.match(files[16], /^0016_.*\.sql$/);

    const booking = await addBooking({
      serviceId: service.id,
      startsAt: new Date("2028-04-10T10:00:00.000Z"),
      endsAt: new Date("2028-04-10T10:30:00.000Z"),
      status: "expired",
    });

    const flaggedAt = new Date("2028-04-10T09:00:00.000Z");

    // Valid attention-flagged created row succeeds.
    const [validRow] = await db
      .insert(schema.payments)
      .values({
        bookingId: booking.id,
        provider: "razorpay",
        providerOrderId: "order_jobs_valid_1",
        amount: service.price,
        currency: service.currency,
        status: "created",
        attentionFlaggedAt: flaggedAt,
        attentionReason: "hold_ended_order_unpaid",
      })
      .returning();
    assert.equal(validRow.attentionReason, "hold_ended_order_unpaid");
    await db.delete(schema.payments);

    const badRows = [
      {
        label: "attention_flagged_at without attention_reason",
        values: {
          status: "created",
          attentionFlaggedAt: flaggedAt,
          attentionReason: null,
        },
      },
      {
        label: "attention_reason without attention_flagged_at",
        values: {
          status: "created",
          attentionFlaggedAt: null,
          attentionReason: "hold_ended_order_unpaid",
        },
      },
      {
        label: "attention_flagged_at on captured row",
        values: {
          status: "captured",
          providerOrderId: "order_jobs_bad_cap",
          providerPaymentId: "pay_jobs_bad_cap",
          attentionFlaggedAt: flaggedAt,
          attentionReason: "hold_ended_order_unpaid",
        },
      },
      {
        label: "attention_flagged_at on failed row",
        values: {
          status: "failed",
          attentionFlaggedAt: flaggedAt,
          attentionReason: "hold_ended_order_unclaimed",
        },
      },
    ];

    for (const entry of badRows) {
      await assert.rejects(
        () =>
          db.insert(schema.payments).values({
            bookingId: booking.id,
            provider: "razorpay",
            amount: service.price,
            currency: service.currency,
            ...entry.values,
          }),
        (error) =>
          pgCodeOf(error) === "23514" &&
          pgConstraintOf(error) === "payments_attention_invariant",
        entry.label,
      );
    }
  });

  it("clears attention_flagged_at and attention_reason when a flagged created payment later captures or fails", async () => {
    const expiredBooking = await addBooking({
      serviceId: service.id,
      startsAt: new Date("2028-04-12T10:00:00.000Z"),
      endsAt: new Date("2028-04-12T10:30:00.000Z"),
      status: "expired",
    });

    const [flaggedOrder] = await db
      .insert(schema.payments)
      .values({
        bookingId: expiredBooking.id,
        provider: "razorpay",
        providerOrderId: "order_late_after_flag",
        amount: service.price,
        currency: service.currency,
        status: "created",
        attentionFlaggedAt: new Date("2028-04-12T08:00:00.000Z"),
        attentionReason: "hold_ended_order_unpaid",
      })
      .returning();

    // Very late capture on expired hold transitions created -> captured (refund_required=true) and clears attention columns.
    const lateCapture = await confirmPayment(
      {
        provider: "razorpay",
        eventId: "evt_late_after_flag",
        eventType: "payment.captured",
        orderId: "order_late_after_flag",
        paymentId: "pay_late_after_flag",
        amount: service.price,
        currency: service.currency,
      },
      { now: new Date("2028-04-12T08:05:00.000Z") },
    );
    assert.deepEqual(lateCapture, { status: "refund_required" });

    const [afterCapture] = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.id, flaggedOrder.id));
    assert.equal(afterCapture.status, "captured");
    assert.equal(afterCapture.refundRequired, true);
    assert.equal(afterCapture.attentionFlaggedAt, null);
    assert.equal(afterCapture.attentionReason, null);

    // Unclaimed row transitioning created -> failed via failPaymentClaim also clears attention columns.
    const secondBooking = await addBooking({
      serviceId: service.id,
      startsAt: new Date("2028-04-12T11:00:00.000Z"),
      endsAt: new Date("2028-04-12T11:30:00.000Z"),
      status: "expired",
    });
    const [unclaimedFlagged] = await db
      .insert(schema.payments)
      .values({
        bookingId: secondBooking.id,
        provider: "razorpay",
        providerOrderId: null,
        amount: service.price,
        currency: service.currency,
        status: "created",
        attentionFlaggedAt: new Date("2028-04-12T08:00:00.000Z"),
        attentionReason: "hold_ended_order_unclaimed",
      })
      .returning();

    const failed = await failPaymentClaim(unclaimedFlagged.id);
    assert.equal(failed.status, "failed");
    assert.equal(failed.attentionFlaggedAt, null);
    assert.equal(failed.attentionReason, null);
  });
});
