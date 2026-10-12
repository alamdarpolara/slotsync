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

