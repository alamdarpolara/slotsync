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
