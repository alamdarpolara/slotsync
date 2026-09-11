"use strict";

// The return URL is not evidence: render the same row under different query strings and read the
// streamed page a customer actually receives.

const assert = require("node:assert/strict");
const { after, beforeEach, describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();
const { renderedMarkup, tagsOf } = require("./support/render-markup.cjs");
const {
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");
const PaymentReturnPage = require("@/app/book/return/[id]/page").default;
const {
  assertKeyboardControls,
  assertNonTextPairs,
  assertTextPairs,
  builtCss,
} = require("./support/accessibility-visual.cjs");
const visualCss = builtCss(process.cwd());
const { readPaymentReturn } = require("@/services/payments/return");

const NOW = new Date("2027-08-01T12:00:00.000Z");
const START = new Date("2027-08-15T09:00:00.000Z");
let service;
let serial = 0;

after(close);

beforeEach(async () => {
  await emptyEveryTable();
  await seedBusiness("Asia/Kolkata");
  service = await addService({
    name: "Return fixture",
    durationMinutes: 60,
    price: 120000,
    currency: "INR",
  });
});

async function makeRow({
  bookingStatus = "pending",
  paymentStatus = null,
  refundRequired = false,
} = {}) {
  const index = serial++;
  const startsAt = new Date(START.getTime() + index * 3_600_000);
  const [booking] = await db
    .insert(schema.bookings)
    .values({
      serviceId: service.id,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 3_600_000),
      customerName: "Return Customer",
      customerEmail: "return@example.com",
      customerPhone: "+919876543210",
      status: bookingStatus,
      holdExpiresAt:
        bookingStatus === "pending" ? new Date(NOW.getTime() + 600_000) : null,
    })
    .returning();

  if (paymentStatus !== null) {
    await db.insert(schema.payments).values({
      bookingId: booking.id,
      provider: "razorpay",
      providerOrderId: `order_return_${index}`,
      providerPaymentId:
        paymentStatus === "captured" || paymentStatus === "refunded"
          ? `pay_return_${index}`
          : null,
      providerRefundId:
        paymentStatus === "refunded" ? `rfnd_return_${index}` : null,
      amount: 120000,
      currency: "INR",
      status: paymentStatus,
      refundRequired,
    });
  }

  return booking;
}
