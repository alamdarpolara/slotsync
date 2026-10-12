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

