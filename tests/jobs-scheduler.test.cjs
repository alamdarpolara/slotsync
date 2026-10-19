"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { join } = require("node:path");
const { after, before, beforeEach, describe, it } = require("node:test");
const { eq, sql } = require("drizzle-orm");

require("./support/load-typescript.cjs").install();

// Required before harness so env memoisation sees synthetic Razorpay credentials.
const { createRazorpayScript } = require("./support/razorpay-provider.cjs");

const {
  HOLD_SWEEP_ADVISORY_LOCK_KEY,
  HOLD_SWEEP_ADVISORY_LOCK_NAMESPACE,
  STUCK_CREATED_PAYMENT_AGE_MS,
  UNPROCESSED_WEBHOOK_AGE_MS,
} = require("@/config/jobs");
const { runScheduledSweeps, startScheduler } = require("@/services/jobs");
const { confirmPayment } = require("@/services/payments/confirmation");
const {
  createFakeEmailProvider,
  createFakeWhatsAppProvider,
} = require("@/services/reminders/fake");
const {
  addBooking,
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");

const ROOT = join(__dirname, "..");
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

describe("unified scheduled jobs runner and multi-instance concurrency", () => {
  let service;
  let seq = 0;

  before(async () => {
    await emptyEveryTable();
    await seedBusiness("Asia/Kolkata", 30);
    service = await addService({
      name: "Scheduler Suite Service",
      durationMinutes: 30,
      price: 75000,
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

  async function nextSlotBooking({ status, startsAt, holdExpiresAt }) {
    seq += 1;
    const start =
      startsAt ??
      new Date(Date.UTC(2028, 6, 10, 6, 0, 0) + seq * 60 * MINUTE_MS);
    const endsAt = new Date(start.getTime() + 30 * MINUTE_MS);
    return addBooking({
      serviceId: service.id,
      startsAt: start,
      endsAt,
      status,
      ...(holdExpiresAt ? { holdExpiresAt } : {}),
      customer: {
        name: "Confidential Name",
        email: "confidential.pii@example.com",
        phone: "+919876543210",
      },
    });
  }

  it("executes all four sweeps in one pass, emits PII-free structured logs, and is a 0-write no-op on immediate repeat", async () => {
    const now = new Date("2028-06-10T12:00:00.000Z");

    // 1. Stale hold due for expiry.
    const staleHold = await nextSlotBooking({
      status: "pending",
      holdExpiresAt: new Date(now.getTime() - 5 * MINUTE_MS),
    });

    // 2. Confirmed booking whose email + whatsapp reminders are due at `now`.
    const confirmedBooking = await nextSlotBooking({
      status: "pending",
      startsAt: new Date(now.getTime() + 20 * HOUR_MS),
      holdExpiresAt: new Date(now.getTime() - 2 * HOUR_MS),
    });
    seq += 1;
    const orderId = `order_sched_full_${seq}`;
    await db.insert(schema.payments).values({
      bookingId: confirmedBooking.id,
      provider: "razorpay",
      providerOrderId: orderId,
      amount: service.price,
      currency: service.currency,
      status: "created",
    });
    await confirmPayment(
      {
        provider: "razorpay",
        eventId: `evt_sched_full_${seq}`,
        eventType: "payment.captured",
        orderId,
        paymentId: `pay_sched_full_${seq}`,
        amount: service.price,
        currency: service.currency,
      },
      { now: new Date(now.getTime() - 25 * HOUR_MS) },
    );
    // Move scheduled_at to `now - 1m` so both channels are due at `now`.
    await db
      .update(schema.reminders)
      .set({ scheduledAt: new Date(now.getTime() - MINUTE_MS) })
      .where(eq(schema.reminders.bookingId, confirmedBooking.id));

    // 3. Cancelled booking owing a refund + stranded unprocessed webhook.
    const cancelledBooking = await nextSlotBooking({ status: "cancelled" });
    await db.insert(schema.payments).values({
      bookingId: cancelledBooking.id,
      provider: "razorpay",
      providerOrderId: "order_sched_refund_1",
      providerPaymentId: "pay_sched_refund_1",
      amount: service.price,
      currency: service.currency,
      status: "captured",
      refundRequired: true,
    });
    await db.insert(schema.webhookEvents).values({
      provider: "razorpay",
      providerEventId: "evt_sched_stranded_1",
      eventType: "payment.captured",
      outcome: "ignored",
      processedAt: null,
      createdAt: new Date(now.getTime() - UNPROCESSED_WEBHOOK_AGE_MS - 1_000),
    });

    // 4. Expired booking with a >30m stuck `created` payment.
    const expiredBooking = await nextSlotBooking({ status: "expired" });
    await db.insert(schema.payments).values({
      bookingId: expiredBooking.id,
      provider: "razorpay",
      providerOrderId: "order_sched_stuck_1",
      amount: service.price,
      currency: service.currency,
      status: "created",
      createdAt: new Date(now.getTime() - STUCK_CREATED_PAYMENT_AGE_MS - 1_000),
    });

    const fakeEmail = createFakeEmailProvider();
    const fakeWhatsApp = createFakeWhatsAppProvider();
    const razorpayScript = createRazorpayScript();
    const logs = [];

    const first = await runScheduledSweeps({
      now,
      transport: razorpayScript.transport,
      channels: { email: fakeEmail, whatsapp: fakeWhatsApp },
      log: (record) => logs.push(record),
    });

    assert.deepEqual(first.holds, { acquiredLock: true, expiredCount: 1 });
    assert.equal(first.reminders.sent, 2);
    assert.equal(first.webhooksAndRefunds.refunds.refunded, 1);
    assert.equal(first.webhooksAndRefunds.strandedWebhooksFlagged, 1);
    assert.equal(first.paymentReconciliation.flaggedCount, 1);

    // Expired hold transitioned cleanly; stuck payment booking was NEVER confirmed.
    const [afterHold] = await db
      .select()
      .from(schema.bookings)
      .where(eq(schema.bookings.id, staleHold.id));
    assert.equal(afterHold.status, "expired");

    const [afterStuckBooking] = await db
      .select()
      .from(schema.bookings)
      .where(eq(schema.bookings.id, expiredBooking.id));
    assert.equal(afterStuckBooking.status, "expired");

    // Structured logs cover all 4 sweeps + warnings and contain ZERO customer PII.
    const completedSweeps = logs
      .filter((r) => r.event === "job.sweep.completed")
      .map((r) => r.sweep)
      .sort();
    assert.deepEqual(completedSweeps, [
      "holds",
      "payment_reconciliation",
      "reminders",
      "webhooks_and_refunds",
    ]);
    const serializedLogs = JSON.stringify(logs);
    assert.ok(!serializedLogs.includes("Confidential Name"));
    assert.ok(!serializedLogs.includes("confidential.pii@example.com"));
    assert.ok(!serializedLogs.includes("+919876543210"));

    // Immediate second pass is a complete 0-effect no-op across all 4 sweeps.
    const second = await runScheduledSweeps({
      now,
      transport: razorpayScript.transport,
      channels: { email: fakeEmail, whatsapp: fakeWhatsApp },
    });
    assert.equal(second.holds.expiredCount, 0);
    assert.equal(second.reminders.attempted, 0);
    assert.equal(second.reminders.sent, 0);
    assert.equal(second.webhooksAndRefunds.refunds.attempted, 0);
    assert.equal(second.webhooksAndRefunds.strandedWebhooksFlagged, 0);
    assert.equal(second.paymentReconciliation.flaggedCount, 0);
    assert.equal(fakeEmail.sent.length, 1);
    assert.equal(fakeWhatsApp.sent.length, 1);
    assert.equal(razorpayScript.requests.length, 1);
  });

  it("runs two concurrent runScheduledSweeps instances safely with SKIP LOCKED and non-blocking advisory locks", async () => {
    await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        db.transaction((tx) => tx.execute(sql.raw(`select ${i + 1}`))),
      ),
    );

    const now = new Date("2028-06-12T12:00:00.000Z");

    // 2 stale holds
    await nextSlotBooking({
      status: "pending",
      holdExpiresAt: new Date(now.getTime() - MINUTE_MS),
    });
    await nextSlotBooking({
      status: "pending",
      holdExpiresAt: new Date(now.getTime() - 2 * MINUTE_MS),
    });

    // 2 confirmed bookings -> 4 due reminders (2 email + 2 whatsapp)
    for (let i = 0; i < 2; i += 1) {
      const b = await nextSlotBooking({
        status: "pending",
        startsAt: new Date(now.getTime() + (18 + i) * HOUR_MS),
        holdExpiresAt: new Date(now.getTime() + 10 * MINUTE_MS),
      });
      seq += 1;
      const oid = `order_conc_jobs_${seq}`;
      await db.insert(schema.payments).values({
        bookingId: b.id,
        provider: "razorpay",
        providerOrderId: oid,
        amount: service.price,
        currency: service.currency,
        status: "created",
      });
      await confirmPayment(
        {
          provider: "razorpay",
          eventId: `evt_conc_jobs_${seq}`,
          eventType: "payment.captured",
          orderId: oid,
          paymentId: `pay_conc_jobs_${seq}`,
          amount: service.price,
          currency: service.currency,
        },
        { now: new Date(now.getTime() - 20 * HOUR_MS) },
      );
      await db
        .update(schema.reminders)
        .set({ scheduledAt: new Date(now.getTime() - MINUTE_MS) })
        .where(eq(schema.reminders.bookingId, b.id));
    }

    // 2 required refunds + 2 stranded webhooks + 2 stuck created payments
    for (let i = 0; i < 2; i += 1) {
      const cancelled = await nextSlotBooking({ status: "cancelled" });
      await db.insert(schema.payments).values({
        bookingId: cancelled.id,
        provider: "razorpay",
        providerOrderId: `order_conc_ref_${i}`,
        providerPaymentId: `pay_conc_ref_${i}`,
        amount: service.price,
        currency: service.currency,
        status: "captured",
        refundRequired: true,
      });

      await db.insert(schema.webhookEvents).values({
        provider: "razorpay",
        providerEventId: `evt_conc_stranded_${i}`,
        eventType: "payment.captured",
        outcome: "ignored",
        processedAt: null,
        createdAt: new Date(now.getTime() - UNPROCESSED_WEBHOOK_AGE_MS - 5_000),
      });

      const expired = await nextSlotBooking({ status: "expired" });
      await db.insert(schema.payments).values({
        bookingId: expired.id,
        provider: "razorpay",
        providerOrderId: `order_conc_stuck_${i}`,
        amount: service.price,
        currency: service.currency,
        status: "created",
        createdAt: new Date(
          now.getTime() - STUCK_CREATED_PAYMENT_AGE_MS - 5_000,
        ),
      });
    }

    let emailSends = 0;
    let waSends = 0;
    const slowEmail = {
      channel: "email",
      async sendReminder() {
        emailSends += 1;
        await new Promise((r) => setTimeout(r, 10));
        return {
          ok: true,
          delivery: { providerMessageId: `re_conc_${emailSends}` },
        };
      },
    };
    const slowWa = {
      channel: "whatsapp",
      async sendReminder() {
        waSends += 1;
        await new Promise((r) => setTimeout(r, 10));
        return {
          ok: true,
          delivery: { providerMessageId: `wamid.conc_${waSends}` },
        };
      },
    };
    const razorpayScript = createRazorpayScript();

    const [a, b] = await Promise.all([
      runScheduledSweeps({
        now,
        transport: razorpayScript.transport,
        channels: { email: slowEmail, whatsapp: slowWa },
      }),
      runScheduledSweeps({
        now,
        transport: razorpayScript.transport,
        channels: { email: slowEmail, whatsapp: slowWa },
      }),
    ]);

    assert.equal(a.holds.expiredCount + b.holds.expiredCount, 2);
    assert.equal(a.reminders.sent + b.reminders.sent, 4);
    assert.equal(emailSends, 2);
    assert.equal(waSends, 2);
    const newlyRefunded = [
      ...a.webhooksAndRefunds.refunds.outcomes,
      ...b.webhooksAndRefunds.refunds.outcomes,
    ].filter((o) => o.status === "refunded").length;
    assert.equal(newlyRefunded, 2);
    assert.equal(razorpayScript.requests.length, 2);
    assert.equal(
      a.webhooksAndRefunds.strandedWebhooksFlagged +
        b.webhooksAndRefunds.strandedWebhooksFlagged,
      2,
    );
    assert.equal(
      a.paymentReconciliation.flaggedCount +
        b.paymentReconciliation.flaggedCount,
      2,
    );

    // Also prove non-blocking advisory-lock skip when another session holds the hold-sweep advisory lock.
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(${HOLD_SWEEP_ADVISORY_LOCK_NAMESPACE}, ${HOLD_SWEEP_ADVISORY_LOCK_KEY})`,
      );
      const contended = await runScheduledSweeps({
        now,
        transport: razorpayScript.transport,
        channels: { email: slowEmail, whatsapp: slowWa },
      });
      assert.deepEqual(contended.holds, {
        acquiredLock: false,
        expiredCount: 0,
      });
    });
  });

  it("starts and stops periodic scheduler loops cleanly and runs scripts/run-jobs.mjs --once with exit 0", async () => {
    const events = [];
    const handle = startScheduler({
      clock: () => new Date("2028-06-15T12:00:00.000Z"),
      intervals: {
        holdExpiryMs: 25,
        reminderDispatchMs: 25,
        webhookRefundMs: 25,
        paymentReconciliationMs: 25,
      },
      channels: {
        email: createFakeEmailProvider(),
        whatsapp: createFakeWhatsAppProvider(),
      },
      log: (record) => events.push(record),
    });

    await new Promise((r) => setTimeout(r, 65));
    await handle.stop();
    const countAfterStop = events.length;
    assert.ok(countAfterStop >= 4);

    await new Promise((r) => setTimeout(r, 40));
    assert.equal(events.length, countAfterStop);

    const cliRun = spawnSync(
      process.execPath,
      ["--env-file-if-exists=.env", "scripts/run-jobs.mjs", "--once"],
      { cwd: ROOT, encoding: "utf8" },
    );
    assert.equal(cliRun.status, 0, cliRun.stderr);
    const lines = cliRun.stdout.trim().split("\n").filter(Boolean);
    assert.equal(lines.length, 4);
    for (const line of lines) {
      const parsed = JSON.parse(line);
      assert.equal(parsed.event, "job.sweep.completed");
    }
  });
});
