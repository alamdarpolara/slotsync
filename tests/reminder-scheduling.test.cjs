"use strict";

const assert = require("node:assert/strict");
const { after, before, beforeEach, describe, it } = require("node:test");
const { eq } = require("drizzle-orm");

require("./support/load-typescript.cjs").install();

const {
  REMINDER_LEAD_MINUTES,
  REMINDER_MIN_LEAD_MINUTES,
} = require("@/config/reminders");
const { computeReminderScheduledAt } = require("@/db/queries/reminders");
const { cancelConfirmedBooking } = require("@/services/bookings");
const {
  confirmPayment,
  reconcileRefundWebhook,
} = require("@/services/payments/confirmation");
const { createFakeProvider } = require("@/services/payments/fake");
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
const HOUR_MS = 60 * MINUTE_MS;

describe("confirmation reminder scheduling and cancellation cleanup", () => {
  let service;
  let seq = 0;

  before(async () => {
    await emptyEveryTable();
    await seedBusiness("Asia/Kolkata", 30);
    service = await addService({
      name: "Scheduled Reminder Cut",
      durationMinutes: 30,
      price: 80000,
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

  async function seedPendingWithOrder({ startsAt, status = "pending" }) {
    seq += 1;
    const endsAt = new Date(startsAt.getTime() + 30 * MINUTE_MS);
    const holdExpiresAt =
      status === "pending"
        ? new Date(startsAt.getTime() - 10 * MINUTE_MS)
        : undefined;

    const booking = await addBooking({
      serviceId: service.id,
      startsAt,
      endsAt,
      status,
      ...(holdExpiresAt ? { holdExpiresAt } : {}),
    });

    const orderId = `order_sched_${seq}`;
    const [payment] = await db
      .insert(schema.payments)
      .values({
        bookingId: booking.id,
        provider: "razorpay",
        providerOrderId: orderId,
        amount: service.price,
        currency: service.currency,
        status: "created",
      })
      .returning();

    return { booking, payment, orderId };
  }

  async function remindersFor(bookingId) {
    return db
      .select()
      .from(schema.reminders)
      .where(eq(schema.reminders.bookingId, bookingId));
  }

  it("computes scheduled_at at starts_at - 24h when >=24h out, starts_at - 60m when 60m..24h out, and null when <60m out", () => {
    const startsAt = new Date("2027-12-01T12:00:00.000Z");

    assert.equal(
      computeReminderScheduledAt(
        startsAt,
        new Date(startsAt.getTime() - 48 * HOUR_MS),
      )?.toISOString(),
      new Date(
        startsAt.getTime() - REMINDER_LEAD_MINUTES * MINUTE_MS,
      ).toISOString(),
    );

    // Exact 24h boundary schedules at startsAt - 24h (== confirmedAt).
    assert.equal(
      computeReminderScheduledAt(
        startsAt,
        new Date(startsAt.getTime() - 24 * HOUR_MS),
      )?.toISOString(),
      new Date(startsAt.getTime() - 24 * HOUR_MS).toISOString(),
    );

    // Between 60m and 24h schedules at startsAt - 60m.
    assert.equal(
      computeReminderScheduledAt(
        startsAt,
        new Date(startsAt.getTime() - 3 * HOUR_MS),
      )?.toISOString(),
      new Date(
        startsAt.getTime() - REMINDER_MIN_LEAD_MINUTES * MINUTE_MS,
      ).toISOString(),
    );

    // Exact 60m boundary schedules at startsAt - 60m (== confirmedAt).
    assert.equal(
      computeReminderScheduledAt(
        startsAt,
        new Date(startsAt.getTime() - 60 * MINUTE_MS),
      )?.toISOString(),
      new Date(startsAt.getTime() - 60 * MINUTE_MS).toISOString(),
    );

    // Strictly under 60m skips scheduling.
    assert.equal(
      computeReminderScheduledAt(
        startsAt,
        new Date(startsAt.getTime() - (60 * MINUTE_MS - 1)),
      ),
      null,
    );
  });

  it("schedules an email reminder in the confirmPayment transaction and stays idempotent on webhook replays", async () => {
    const startsAt = new Date("2027-12-10T10:00:00.000Z");
    const confirmedAt = new Date("2027-12-08T10:00:00.000Z");
    const { booking, orderId } = await seedPendingWithOrder({ startsAt });

    const outcome = await confirmPayment(
      {
        provider: "razorpay",
        eventId: "evt_sched_confirm_1",
        eventType: "payment.captured",
        orderId,
        paymentId: "pay_sched_1",
        amount: service.price,
        currency: service.currency,
      },
      { now: confirmedAt },
    );
    assert.deepEqual(outcome, { status: "confirmed" });

    const rows = await remindersFor(booking.id);
    const emailRows = rows.filter((row) => row.type === "email");
    assert.equal(emailRows.length, 1);
    assert.equal(
      emailRows[0].scheduledAt.toISOString(),
      "2027-12-09T10:00:00.000Z",
    );
    assert.equal(emailRows[0].sentAt, null);
    assert.equal(emailRows[0].attempts, 0);

    // Exact event replay and distinct-event already_confirmed both leave a single email row.
    const replay = await confirmPayment(
      {
        provider: "razorpay",
        eventId: "evt_sched_confirm_1",
        eventType: "payment.captured",
        orderId,
        paymentId: "pay_sched_1",
        amount: service.price,
        currency: service.currency,
      },
      { now: confirmedAt },
    );
    assert.deepEqual(replay, { status: "replay" });

    const secondDelivery = await confirmPayment(
      {
        provider: "razorpay",
        eventId: "evt_sched_confirm_2",
        eventType: "payment.captured",
        orderId,
        paymentId: "pay_sched_1",
        amount: service.price,
        currency: service.currency,
      },
      { now: confirmedAt },
    );
    assert.deepEqual(secondDelivery, {
      status: "ignored",
      reason: "already_confirmed",
    });

    const afterReplays = await remindersFor(booking.id);
    assert.equal(afterReplays.filter((row) => row.type === "email").length, 1);
  });

  it("schedules at starts_at - 60m for short-notice (>=60m) confirmations and skips scheduling when confirmed <60m out or refused", async () => {
    const shortStartsAt = new Date("2027-12-12T10:00:00.000Z");
    const shortConfirmedAt = new Date("2027-12-12T07:00:00.000Z");
    const shortNotice = await seedPendingWithOrder({ startsAt: shortStartsAt });

    await confirmPayment(
      {
        provider: "razorpay",
        eventId: "evt_short_notice",
        eventType: "payment.captured",
        orderId: shortNotice.orderId,
        paymentId: "pay_short_notice",
        amount: service.price,
        currency: service.currency,
      },
      { now: shortConfirmedAt },
    );
    const shortRows = (await remindersFor(shortNotice.booking.id)).filter(
      (row) => row.type === "email",
    );
    assert.equal(shortRows.length, 1);
    assert.equal(
      shortRows[0].scheduledAt.toISOString(),
      "2027-12-12T09:00:00.000Z",
    );

    const urgentStartsAt = new Date("2027-12-12T14:00:00.000Z");
    const urgentConfirmedAt = new Date("2027-12-12T13:30:00.000Z");
    const urgent = await seedPendingWithOrder({ startsAt: urgentStartsAt });

    const urgentOutcome = await confirmPayment(
      {
        provider: "razorpay",
        eventId: "evt_urgent_notice",
        eventType: "payment.captured",
        orderId: urgent.orderId,
        paymentId: "pay_urgent_notice",
        amount: service.price,
        currency: service.currency,
      },
      { now: urgentConfirmedAt },
    );
    assert.deepEqual(urgentOutcome, { status: "confirmed" });
    assert.deepEqual(await remindersFor(urgent.booking.id), []);

    // Refused mismatch and late capture on expired hold schedule zero reminders.
    const expiredStartsAt = new Date("2027-12-13T10:00:00.000Z");
    const expired = await seedPendingWithOrder({
      startsAt: expiredStartsAt,
      status: "expired",
    });
    const lateOutcome = await confirmPayment(
      {
        provider: "razorpay",
        eventId: "evt_late_capture",
        eventType: "payment.captured",
        orderId: expired.orderId,
        paymentId: "pay_late_capture",
        amount: service.price,
        currency: service.currency,
      },
      { now: new Date("2027-12-11T10:00:00.000Z") },
    );
    assert.deepEqual(lateOutcome, { status: "refund_required" });
    assert.deepEqual(await remindersFor(expired.booking.id), []);
  });

  it("deletes unsent reminder rows on cancellation or refund webhook while preserving already-sent audit rows", async () => {
    const fakePayments = createFakeProvider({ name: "razorpay" });

    // Case 1: unsent reminder is deleted when cancelConfirmedBooking runs.
    const startsOne = new Date("2027-12-15T10:00:00.000Z");
    const first = await seedPendingWithOrder({ startsAt: startsOne });
    await confirmPayment(
      {
        provider: "razorpay",
        eventId: "evt_cancel_unsent",
        eventType: "payment.captured",
        orderId: first.orderId,
        paymentId: "pay_cancel_unsent",
        amount: service.price,
        currency: service.currency,
      },
      { now: new Date("2027-12-13T10:00:00.000Z") },
    );
    assert.ok((await remindersFor(first.booking.id)).length >= 1);

    const cancelledOne = await cancelConfirmedBooking(
      { bookingId: first.booking.id },
      {
        now: new Date("2027-12-13T12:00:00.000Z"),
        resolveProvider: () => ({ ok: true, provider: fakePayments }),
      },
    );
    assert.equal(cancelledOne.ok, true);
    assert.deepEqual(await remindersFor(first.booking.id), []);

    // Case 2: already-sent reminder is preserved as an immutable audit record on owner cancellation.
    const startsTwo = new Date("2027-12-16T10:00:00.000Z");
    const second = await seedPendingWithOrder({ startsAt: startsTwo });
    await confirmPayment(
      {
        provider: "razorpay",
        eventId: "evt_cancel_sent",
        eventType: "payment.captured",
        orderId: second.orderId,
        paymentId: "pay_cancel_sent",
        amount: service.price,
        currency: service.currency,
      },
      { now: new Date("2027-12-14T10:00:00.000Z") },
    );
    const sentTimestamp = new Date("2027-12-15T10:00:05.000Z");
    await db
      .update(schema.reminders)
      .set({
        sentAt: sentTimestamp,
        providerMessageId: "re_already_sent_audit",
        claimedAt: null,
        attempts: 1,
      })
      .where(eq(schema.reminders.bookingId, second.booking.id));

    const cancelledTwo = await cancelConfirmedBooking(
      { bookingId: second.booking.id },
      {
        now: new Date("2027-12-15T11:00:00.000Z"),
        resolveProvider: () => ({ ok: true, provider: fakePayments }),
      },
    );
    assert.equal(cancelledTwo.ok, true);
    const preserved = (await remindersFor(second.booking.id)).filter(
      (row) => row.type === "email",
    );
    assert.equal(preserved.length, 1);
    assert.equal(preserved[0].providerMessageId, "re_already_sent_audit");

    // Case 3: out-of-band provider refund webhook also deletes unsent reminders.
    const startsThree = new Date("2027-12-17T10:00:00.000Z");
    const third = await seedPendingWithOrder({ startsAt: startsThree });
    await confirmPayment(
      {
        provider: "razorpay",
        eventId: "evt_oob_confirm",
        eventType: "payment.captured",
        orderId: third.orderId,
        paymentId: "pay_oob_refund",
        amount: service.price,
        currency: service.currency,
      },
      { now: new Date("2027-12-15T10:00:00.000Z") },
    );
    assert.ok((await remindersFor(third.booking.id)).length >= 1);

    const oob = await reconcileRefundWebhook(
      {
        provider: "razorpay",
        eventId: "evt_oob_refunded",
        eventType: "refund.processed",
        kind: "refunded",
        paymentId: "pay_oob_refund",
        refundId: "rfnd_oob_1",
        amount: service.price,
        currency: service.currency,
      },
      { now: new Date("2027-12-15T12:00:00.000Z") },
    );
    assert.deepEqual(oob, { status: "refunded" });
    assert.deepEqual(await remindersFor(third.booking.id), []);
  });

  it("schedules both email and whatsapp rows on confirmation and deletes only unsent channels on cancel", async () => {
    const fakePayments = createFakeProvider({ name: "razorpay" });
    const startsAt = new Date("2027-12-20T10:00:00.000Z");
    const confirmedAt = new Date("2027-12-18T10:00:00.000Z");
    const seeded = await seedPendingWithOrder({ startsAt });

    const outcome = await confirmPayment(
      {
        provider: "razorpay",
        eventId: "evt_dual_schedule_1",
        eventType: "payment.captured",
        orderId: seeded.orderId,
        paymentId: "pay_dual_schedule_1",
        amount: service.price,
        currency: service.currency,
      },
      { now: confirmedAt },
    );
    assert.deepEqual(outcome, { status: "confirmed" });

    const rows = await remindersFor(seeded.booking.id);
    assert.deepEqual(rows.map((row) => row.type).sort(), ["email", "whatsapp"]);
    for (const row of rows) {
      assert.equal(row.scheduledAt.toISOString(), "2027-12-19T10:00:00.000Z");
      assert.equal(row.sentAt, null);
    }

    // Mark email as already sent while whatsapp remains unsent, then cancel.
    const emailRow = rows.find((row) => row.type === "email");
    await db
      .update(schema.reminders)
      .set({
        sentAt: new Date("2027-12-19T10:00:02.000Z"),
        providerMessageId: "re_dual_sent_1",
        attempts: 1,
      })
      .where(eq(schema.reminders.id, emailRow.id));

    const cancelled = await cancelConfirmedBooking(
      { bookingId: seeded.booking.id },
      {
        now: new Date("2027-12-19T10:05:00.000Z"),
        resolveProvider: () => ({ ok: true, provider: fakePayments }),
      },
    );
    assert.equal(cancelled.ok, true);

    const remaining = await remindersFor(seeded.booking.id);
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].type, "email");
    assert.equal(remaining[0].providerMessageId, "re_dual_sent_1");
  });
});
