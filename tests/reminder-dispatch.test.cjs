"use strict";

const assert = require("node:assert/strict");
const { after, before, beforeEach, describe, it } = require("node:test");
const { eq, sql } = require("drizzle-orm");

require("./support/load-typescript.cjs").install();

const {
  REMINDER_CLAIM_LEASE_SECONDS,
  REMINDER_MAX_ATTEMPTS,
} = require("@/config/reminders");
const { confirmPayment } = require("@/services/payments/confirmation");
const {
  dispatchReminder,
  sendDueReminders,
} = require("@/services/reminders/dispatch");
const {
  createFakeEmailProvider,
  createFakeWhatsAppProvider,
} = require("@/services/reminders/fake");
const { createResendEmailProvider } = require("@/services/reminders/resend");
const {
  createWhatsAppReminderProvider,
} = require("@/services/reminders/whatsapp");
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

describe("SKIP LOCKED reminder claim and atomic sent_at dispatch", () => {
  let service;
  let seq = 0;

  before(async () => {
    await emptyEveryTable();
    await seedBusiness("Asia/Kolkata", 30);
    service = await addService({
      name: "Dispatch Reminder Service",
      durationMinutes: 30,
      price: 65000,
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

  async function confirmBookingForSlot(startsAt, confirmedAt) {
    seq += 1;
    const endsAt = new Date(startsAt.getTime() + 30 * MINUTE_MS);
    const booking = await addBooking({
      serviceId: service.id,
      startsAt,
      endsAt,
      status: "pending",
      holdExpiresAt: new Date(confirmedAt.getTime() + 10 * MINUTE_MS),
      customer: {
        name: `Customer ${seq}`,
        email: `customer.${seq}@example.com`,
        phone: `+9198000000${String(seq).padStart(2, "0")}`,
      },
    });

    const orderId = `order_disp_${seq}`;
    await db.insert(schema.payments).values({
      bookingId: booking.id,
      provider: "razorpay",
      providerOrderId: orderId,
      amount: service.price,
      currency: service.currency,
      status: "created",
    });

    const outcome = await confirmPayment(
      {
        provider: "razorpay",
        eventId: `evt_disp_${seq}`,
        eventType: "payment.captured",
        orderId,
        paymentId: `pay_disp_${seq}`,
        amount: service.price,
        currency: service.currency,
      },
      { now: confirmedAt },
    );
    assert.deepEqual(outcome, { status: "confirmed" });

    const rows = await db
      .select()
      .from(schema.reminders)
      .where(eq(schema.reminders.bookingId, booking.id));
    const emailReminder = rows.find((row) => row.type === "email");
    assert.ok(emailReminder);

    return { booking, reminder: emailReminder };
  }

  async function reminderById(id) {
    const [row] = await db
      .select()
      .from(schema.reminders)
      .where(eq(schema.reminders.id, id));
    return row;
  }

  it("commits the claim transaction before calling sendReminder and atomically records sent_at + provider_message_id after", async () => {
    const startsAt = new Date("2028-01-10T10:00:00.000Z");
    const confirmedAt = new Date("2028-01-08T10:00:00.000Z");
    const dueNow = new Date("2028-01-09T10:00:05.000Z");
    const { reminder } = await confirmBookingForSlot(startsAt, confirmedAt);

    let observedDuringHttp = null;
    const provider = createResendEmailProvider({
      apiKey: "re_test_TwoTxKey",
      fromEmail: "bookings@example.com",
      transport: async () => {
        // Read from outside the claim transaction: claimed_at and attempts=1 must already be committed.
        observedDuringHttp = await reminderById(reminder.id);
        return {
          status: 200,
          body: JSON.stringify({ id: "re_msg_committed_1" }),
        };
      },
    });

    const outcome = await dispatchReminder(reminder.id, {
      now: dueNow,
      channels: { email: provider },
    });

    assert.ok(observedDuringHttp);
    assert.equal(
      observedDuringHttp.claimedAt?.toISOString(),
      dueNow.toISOString(),
    );
    assert.equal(observedDuringHttp.attempts, 1);
    assert.equal(observedDuringHttp.sentAt, null);

    assert.equal(outcome.status, "sent");
    assert.equal(outcome.providerMessageId, "re_msg_committed_1");

    const settled = await reminderById(reminder.id);
    assert.equal(settled.sentAt?.toISOString(), dueNow.toISOString());
    assert.equal(settled.providerMessageId, "re_msg_committed_1");
    assert.equal(settled.claimedAt, null);
    assert.equal(settled.attempts, 1);

    // Re-dispatching an already-sent row is a pure read no-op.
    const repeat = await dispatchReminder(reminder.id, {
      now: dueNow,
      channels: { email: provider },
    });
    assert.equal(repeat.status, "already_sent");
  });

  it("sweeps only due reminders in scheduled_at order and prevents duplicate sends under concurrent SKIP LOCKED sweeps", async () => {
    // Warm pool connections so concurrent transactions contend simultaneously.
    await Promise.all(
      Array.from({ length: 4 }, (_, i) =>
        db.transaction((tx) => tx.execute(sql.raw(`select ${i + 1}`))),
      ),
    );

    const confirmedAt = new Date("2028-01-15T06:00:00.000Z");
    const first = await confirmBookingForSlot(
      new Date("2028-01-17T08:00:00.000Z"),
      confirmedAt,
    );
    const second = await confirmBookingForSlot(
      new Date("2028-01-17T09:00:00.000Z"),
      confirmedAt,
    );
    const third = await confirmBookingForSlot(
      new Date("2028-01-17T10:00:00.000Z"),
      confirmedAt,
    );
    // Fourth booking is 2 days later -> not due at sweepNow.
    const future = await confirmBookingForSlot(
      new Date("2028-01-19T10:00:00.000Z"),
      confirmedAt,
    );

    const sweepNow = new Date("2028-01-16T10:05:00.000Z");
    const httpCalls = [];
    const provider = createResendEmailProvider({
      apiKey: "re_test_ConcurrentSweep",
      fromEmail: "bookings@example.com",
      transport: async (req) => {
        httpCalls.push(req.headers["idempotency-key"]);
        await new Promise((resolve) => setTimeout(resolve, 15));
        return {
          status: 200,
          body: JSON.stringify({ id: `re_conc_${httpCalls.length}` }),
        };
      },
    });

    const [sweepA, sweepB] = await Promise.all([
      sendDueReminders({ now: sweepNow, channels: { email: provider } }),
      sendDueReminders({ now: sweepNow, channels: { email: provider } }),
    ]);

    assert.equal(sweepA.sent + sweepB.sent, 3);
    assert.equal(httpCalls.length, 3);
    assert.equal(new Set(httpCalls).size, 3);

    for (const due of [first, second, third]) {
      const row = await reminderById(due.reminder.id);
      assert.ok(row.sentAt);
      assert.ok(row.providerMessageId);
      assert.equal(row.claimedAt, null);
    }

    const futureRow = await reminderById(future.reminder.id);
    assert.equal(futureRow.sentAt, null);

    // Concurrent direct dispatchReminder(sameId) also lets only one caller claim.
    const singleDue = await confirmBookingForSlot(
      new Date("2028-01-17T11:00:00.000Z"),
      confirmedAt,
    );
    let singleCalls = 0;
    const slowFake = {
      channel: "email",
      async sendReminder() {
        singleCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 20));
        return {
          ok: true,
          delivery: { providerMessageId: "re_single_winner" },
        };
      },
    };

    const singleDueNow = new Date("2028-01-16T11:05:00.000Z");
    const [one, two] = await Promise.all([
      dispatchReminder(singleDue.reminder.id, {
        now: singleDueNow,
        channels: { email: slowFake },
      }),
      dispatchReminder(singleDue.reminder.id, {
        now: singleDueNow,
        channels: { email: slowFake },
      }),
    ]);

    const statuses = [one.status, two.status].sort();
    assert.deepEqual(statuses, ["in_progress", "sent"]);
    assert.equal(singleCalls, 1);
  });

  it("retries 5xx/429/timeout with the same Idempotency-Key, caps malformed 2xx at REMINDER_MAX_ATTEMPTS, permanently fails 4xx, and reclaims expired leases", async () => {
    const confirmedAt = new Date("2028-02-01T08:00:00.000Z");
    const dueNow = new Date("2028-02-02T12:00:00.000Z");

    // 1. Transient 503 -> 429 -> 200 reuses exact Idempotency-Key across sweeps.
    const transient = await confirmBookingForSlot(
      new Date("2028-02-03T08:00:00.000Z"),
      confirmedAt,
    );
    const seenKeys = [];
    const responses = [
      { status: 503, body: "unavailable" },
      { status: 429, body: JSON.stringify({ name: "rate_limit_exceeded" }) },
      { status: 200, body: JSON.stringify({ id: "re_recovered_ok" }) },
    ];
    const retryProvider = createResendEmailProvider({
      apiKey: "re_test_RetryKey",
      fromEmail: "bookings@example.com",
      transport: async (req) => {
        seenKeys.push(req.headers["idempotency-key"]);
        return responses.shift();
      },
    });

    const firstPass = await sendDueReminders({
      now: dueNow,
      channels: { email: retryProvider },
    });
    assert.equal(firstPass.attempted, 1);
    assert.equal(firstPass.retryableFailed, 1);
    assert.equal((await reminderById(transient.reminder.id)).sentAt, null);
    assert.equal((await reminderById(transient.reminder.id)).claimedAt, null);

    const secondPass = await sendDueReminders({
      now: new Date(dueNow.getTime() + MINUTE_MS),
      channels: { email: retryProvider },
    });
    assert.equal(secondPass.retryableFailed, 1);

    const thirdPass = await sendDueReminders({
      now: new Date(dueNow.getTime() + 2 * MINUTE_MS),
      channels: { email: retryProvider },
    });
    assert.equal(thirdPass.sent, 1);
    assert.deepEqual(seenKeys, [
      `reminder:${transient.reminder.id}`,
      `reminder:${transient.reminder.id}`,
      `reminder:${transient.reminder.id}`,
    ]);
    assert.equal((await reminderById(transient.reminder.id)).attempts, 3);

    // 2. Permanent 422 failure sets failed_at + failure_code and is never retried.
    const refused = await confirmBookingForSlot(
      new Date("2028-02-03T09:00:00.000Z"),
      confirmedAt,
    );
    let refusedCalls = 0;
    const refusingProvider = createResendEmailProvider({
      apiKey: "re_test_RefusedKey",
      fromEmail: "bookings@example.com",
      transport: async () => {
        refusedCalls += 1;
        return {
          status: 422,
          body: JSON.stringify({ name: "validation_error" }),
        };
      },
    });

    const permSweep = await sendDueReminders({
      now: dueNow,
      channels: { email: refusingProvider },
    });
    assert.equal(permSweep.permanentlyFailed, 1);
    const failedRow = await reminderById(refused.reminder.id);
    assert.ok(failedRow.failedAt);
    assert.equal(failedRow.failureCode, "validation_error");
    assert.equal(failedRow.claimedAt, null);

    const nextPermSweep = await sendDueReminders({
      now: new Date(dueNow.getTime() + 5 * MINUTE_MS),
      channels: { email: refusingProvider },
    });
    assert.equal(nextPermSweep.attempted, 0);
    assert.equal(refusedCalls, 1);

    // 3. Malformed 2xx retries until REMINDER_MAX_ATTEMPTS (5), then marks malformed_exhausted.
    const malformed = await confirmBookingForSlot(
      new Date("2028-02-03T10:00:00.000Z"),
      confirmedAt,
    );
    const malformedProvider = createResendEmailProvider({
      apiKey: "re_test_MalformedKey",
      fromEmail: "bookings@example.com",
      transport: async () => ({ status: 200, body: "{}" }),
    });

    for (let attempt = 1; attempt <= REMINDER_MAX_ATTEMPTS; attempt += 1) {
      const out = await dispatchReminder(malformed.reminder.id, {
        now: new Date(dueNow.getTime() + attempt * MINUTE_MS),
        channels: { email: malformedProvider },
      });
      if (attempt < REMINDER_MAX_ATTEMPTS) {
        assert.equal(out.status, "retryable_failure");
      } else {
        assert.equal(out.status, "permanently_failed");
        assert.equal(out.code, "malformed_exhausted");
      }
    }

    // 4. Crash lease recovery: blocked inside 60s lease, reclaimed once >= 60s old.
    const leased = await confirmBookingForSlot(
      new Date("2028-02-03T11:00:00.000Z"),
      confirmedAt,
    );
    await db
      .update(schema.reminders)
      .set({ claimedAt: dueNow, attempts: 1 })
      .where(eq(schema.reminders.id, leased.reminder.id));

    const fakeEmail = createFakeEmailProvider();
    const stillActive = await dispatchReminder(leased.reminder.id, {
      now: new Date(
        dueNow.getTime() + (REMINDER_CLAIM_LEASE_SECONDS - 1) * 1_000,
      ),
      channels: { email: fakeEmail },
    });
    assert.equal(stillActive.status, "in_progress");
    assert.equal(fakeEmail.sent.length, 0);

    const reclaimed = await dispatchReminder(leased.reminder.id, {
      now: new Date(dueNow.getTime() + REMINDER_CLAIM_LEASE_SECONDS * 1_000),
      channels: { email: fakeEmail },
    });
    assert.equal(reclaimed.status, "sent");
    assert.equal(fakeEmail.sent.length, 1);
  });

  it("enforces pre-send guards for past or cancelled bookings and skips cleanly when Resend env keys are absent", async () => {
    const confirmedAt = new Date("2028-02-10T08:00:00.000Z");
    const fakeEmail = createFakeEmailProvider();

    // Past appointment (now >= startsAt) is retired as appointment_passed without sending.
    const past = await confirmBookingForSlot(
      new Date("2028-02-12T08:00:00.000Z"),
      confirmedAt,
    );
    const pastOut = await dispatchReminder(past.reminder.id, {
      now: new Date("2028-02-12T08:00:00.000Z"),
      channels: { email: fakeEmail },
    });
    assert.equal(pastOut.status, "permanently_failed");
    assert.equal(pastOut.code, "appointment_passed");
    assert.equal(fakeEmail.sent.length, 0);

    // Non-confirmed booking deletes unsent reminder row without sending.
    const cancelled = await confirmBookingForSlot(
      new Date("2028-02-12T09:00:00.000Z"),
      confirmedAt,
    );
    await db
      .update(schema.bookings)
      .set({ status: "cancelled", holdExpiresAt: null })
      .where(eq(schema.bookings.id, cancelled.booking.id));

    const cancelledOut = await dispatchReminder(cancelled.reminder.id, {
      now: new Date("2028-02-11T09:30:00.000Z"),
      channels: { email: fakeEmail },
    });
    assert.equal(cancelledOut.status, "skipped");
    assert.equal(cancelledOut.reason, "booking_not_confirmed");
    assert.equal(await reminderById(cancelled.reminder.id), undefined);
    assert.equal(fakeEmail.sent.length, 0);

    // Unconfigured default Resend channel (no env keys in CI) skips without throwing or burning attempts.
    const unconfigured = await confirmBookingForSlot(
      new Date("2028-02-12T10:00:00.000Z"),
      confirmedAt,
    );
    const sweepUnconf = await sendDueReminders({
      now: new Date("2028-02-11T10:30:00.000Z"),
    });
    assert.equal(sweepUnconf.attempted, 0);
    assert.ok(sweepUnconf.unconfiguredChannels.includes("email"));

    const directUnconf = await dispatchReminder(unconfigured.reminder.id, {
      now: new Date("2028-02-11T10:30:00.000Z"),
    });
    assert.equal(directUnconf.status, "skipped");
    assert.equal(directUnconf.reason, "channel_not_configured");
    const untouched = await reminderById(unconfigured.reminder.id);
    assert.equal(untouched.attempts, 0);
    assert.equal(untouched.claimedAt, null);
    assert.equal(untouched.failedAt, null);
  });

  it("dispatches both email and whatsapp channels via the shared sweep engine and isolates per-channel failures", async () => {
    const confirmedAt = new Date("2028-03-01T08:00:00.000Z");
    const dueNow = new Date("2028-03-02T10:30:00.000Z");

    const { booking } = await confirmBookingForSlot(
      new Date("2028-03-03T10:00:00.000Z"),
      confirmedAt,
    );

    const emailProvider = createResendEmailProvider({
      apiKey: "re_test_DualSweepKey",
      fromEmail: "bookings@example.com",
      transport: async () => ({
        status: 200,
        body: JSON.stringify({ id: "re_dual_msg_101" }),
      }),
    });
    const whatsappProvider = createWhatsAppReminderProvider({
      accessToken: "whatsapp_test_dual_sweep_token",
      phoneNumberId: "109876543210123",
      templateName: "appointment_reminder",
      templateLanguage: "en",
      transport: async () => ({
        status: 200,
        body: JSON.stringify({
          messaging_product: "whatsapp",
          messages: [{ id: "wamid.dual_msg_202" }],
        }),
      }),
    });

    const bothSweep = await sendDueReminders({
      now: dueNow,
      channels: { email: emailProvider, whatsapp: whatsappProvider },
    });
    assert.equal(bothSweep.attempted, 2);
    assert.equal(bothSweep.sent, 2);
    assert.deepEqual(bothSweep.unconfiguredChannels, []);

    const settledRows = await db
      .select()
      .from(schema.reminders)
      .where(eq(schema.reminders.bookingId, booking.id));
    const settledEmail = settledRows.find((r) => r.type === "email");
    const settledWa = settledRows.find((r) => r.type === "whatsapp");
    assert.equal(settledEmail.providerMessageId, "re_dual_msg_101");
    assert.equal(settledWa.providerMessageId, "wamid.dual_msg_202");

    // Re-running is a 0-attempt no-op across both channels.
    const secondSweep = await sendDueReminders({
      now: dueNow,
      channels: { email: emailProvider, whatsapp: whatsappProvider },
    });
    assert.equal(secondSweep.attempted, 0);
    assert.equal(secondSweep.sent, 0);

    // Independent channel failure isolation: email succeeds while whatsapp permanently fails.
    const secondBooking = await confirmBookingForSlot(
      new Date("2028-03-03T09:00:00.000Z"),
      confirmedAt,
    );
    const fakeEmail = createFakeEmailProvider();
    const fakeWa = createFakeWhatsAppProvider();
    fakeWa.failNextWith({
      reason: "refused",
      code: "graph_132000",
      message: "Template parameter count mismatch",
    });

    const mixedSweep = await sendDueReminders({
      now: dueNow,
      channels: { email: fakeEmail, whatsapp: fakeWa },
    });
    assert.equal(mixedSweep.sent, 1);
    assert.equal(mixedSweep.permanentlyFailed, 1);

    const mixedRows = await db
      .select()
      .from(schema.reminders)
      .where(eq(schema.reminders.bookingId, secondBooking.booking.id));
    const mixedEmail = mixedRows.find((r) => r.type === "email");
    const mixedWa = mixedRows.find((r) => r.type === "whatsapp");
    assert.ok(mixedEmail.sentAt);
    assert.equal(mixedWa.sentAt, null);
    assert.equal(mixedWa.failureCode, "graph_132000");
  });
});
