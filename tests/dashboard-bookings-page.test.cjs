"use strict";

// Rendered owner Bookings list (/dashboard):
//   - signed-out redirect, stranger "Not the owner" denial, and authenticated owner shell;
//   - GET date-range/status/page filter form with associated labels;
//   - total match count, 50-row pagination links, refund_required badge, and detail links;
//   - strict PII rule: customerName rendered on list rows, zero email/phone in list HTML,
//     URLs, or console output.

const assert = require("node:assert/strict");
const { after, beforeEach, describe, it } = require("node:test");

const {
  attributeOf,
  renderedMarkup,
  tagsOf,
} = require("./support/render-markup.cjs");

require("./support/load-typescript.cjs").install();

const {
  addBooking,
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
  signInAs,
} = require("./support/harness.cjs");

const { OwnerBookingsRoute } = require("@/components/dashboard/bookings-route");

const NOW = new Date("2026-11-28T08:00:00.000Z");

const isSignInRedirect = (error) =>
  String(error?.digest ?? "").startsWith("NEXT_REDIRECT") &&
  String(error?.digest ?? "").includes("/sign-in");

async function renderList(searchParams = {}) {
  return renderedMarkup({
    path: "/dashboard",
    render: () =>
      OwnerBookingsRoute({
        searchParams: Promise.resolve(searchParams),
        readOptions: { now: NOW },
      }),
  });
}

beforeEach(async () => {
  await emptyEveryTable();
  signInAs("owner");
});

after(async () => {
  await emptyEveryTable();
  await close();
});

describe("the /dashboard owner bookings page", () => {
  it("redirects a signed-out visitor and denies a signed-in stranger before reading bookings", async () => {
    await seedBusiness("Asia/Kolkata", 30);
    const service = await addService({
      name: "Private Consult",
      durationMinutes: 30,
      price: 50000,
      currency: "INR",
    });
    await addBooking({
      serviceId: service.id,
      startsAt: new Date("2026-12-02T05:00:00.000Z"),
      endsAt: new Date("2026-12-02T05:30:00.000Z"),
      customer: {
        name: "Confidential Client",
        email: "confidential@example.com",
        phone: "+919800001111",
      },
    });

    signInAs("signed-out");
    await assert.rejects(() => renderList(), isSignInRedirect);

    signInAs("stranger");
    const strangerMarkup = await renderList();

    assert.ok(strangerMarkup.includes("Not the owner"));
    assert.ok(!strangerMarkup.includes("Confidential Client"));
    assert.ok(!strangerMarkup.includes("confidential@example.com"));
    assert.ok(!strangerMarkup.includes("Private Consult"));
  });

  it("renders navigation, filter labels, match count, customerName only, refund badge, and detail links", async () => {
    await seedBusiness("Asia/Kolkata", 30);
    const service = await addService({
      name: "Signature Cut",
      durationMinutes: 60,
      price: 90000,
      currency: "INR",
    });

    const confirmed = await addBooking({
      serviceId: service.id,
      startsAt: new Date("2026-12-02T05:00:00.000Z"),
      endsAt: new Date("2026-12-02T06:00:00.000Z"),
      status: "confirmed",
      customer: {
        name: "Meera Nair",
        email: "meera.secret@example.com",
        phone: "+919877776666",
      },
    });
    await db.insert(schema.payments).values({
      bookingId: confirmed.id,
      provider: "razorpay",
      providerOrderId: "order_dash_1",
      providerPaymentId: "pay_dash_1",
      amount: 90000,
      currency: "INR",
      status: "captured",
      refundRequired: false,
    });

    const refundDue = await addBooking({
      serviceId: service.id,
      startsAt: new Date("2026-12-04T07:00:00.000Z"),
      endsAt: new Date("2026-12-04T08:00:00.000Z"),
      status: "cancelled",
      customer: {
        name: "Kabir Das",
        email: "kabir.secret@example.com",
        phone: "+919855554444",
      },
    });
    await db.insert(schema.payments).values({
      bookingId: refundDue.id,
      provider: "razorpay",
      providerOrderId: "order_dash_2",
      providerPaymentId: "pay_dash_2",
      amount: 90000,
      currency: "INR",
      status: "captured",
      refundRequired: true,
    });

    const logs = [];
    const origWarn = console.warn;
    const origLog = console.log;
    console.warn = (...parts) => logs.push(parts.join(" "));
    console.log = (...parts) => logs.push(parts.join(" "));

    let markup;
    try {
      markup = await renderList();
    } finally {
      console.warn = origWarn;
      console.log = origLog;
    }

