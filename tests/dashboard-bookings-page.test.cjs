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

    // One h1, three owner nav links, and three labelled filter controls.
    assert.equal(tagsOf(markup, "h1").length, 1);
    assert.ok(markup.includes(">Bookings</h1>"));
    assert.equal(tagsOf(markup, "label").length, 3);

    const anchors = tagsOf(markup, "a");
    const hrefs = anchors.map((tag) => attributeOf(tag, "href"));

    assert.ok(hrefs.includes("/dashboard"));
    assert.ok(hrefs.includes("/dashboard/availability"));
    assert.ok(hrefs.includes("/dashboard/services"));
    assert.ok(hrefs.includes(`/dashboard/bookings/${confirmed.id}`));
    assert.ok(hrefs.includes(`/dashboard/bookings/${refundDue.id}`));

    // Match count, local Asia/Kolkata times (05:00Z -> 10:30 IST, 07:00Z -> 12:30 IST), and refund badge.
    assert.ok(markup.includes("Showing 1–2 of 2 matching bookings"));
    assert.ok(markup.includes("10:30–11:30"));
    assert.ok(markup.includes("12:30–13:30"));
    assert.ok(markup.includes('data-refund-required="true"'));
    assert.ok(markup.includes("Refund required"));

    // Customer name appears on list rows; customer email and phone NEVER appear in list HTML, URLs, or logs.
    assert.ok(markup.includes("Meera Nair"));
    assert.ok(markup.includes("Kabir Das"));
    assert.ok(!markup.includes("meera.secret@example.com"));
    assert.ok(!markup.includes("kabir.secret@example.com"));
    assert.ok(!markup.includes("+919877776666"));
    assert.ok(!markup.includes("+919855554444"));

    const joinedLogs = logs.join("\n");
    assert.ok(!joinedLogs.includes("Meera"));
    assert.ok(!joinedLogs.includes("meera.secret@example.com"));
    assert.ok(!joinedLogs.includes("+919877776666"));
  });

  it("renders non-PII pagination links across fifty-row pages and rejects PII query parameters", async () => {
    await seedBusiness("Asia/Kolkata", 30);
    const service = await addService({
      name: "Quick Trim",
      durationMinutes: 30,
      price: 30000,
      currency: "INR",
    });

    const baseMs = Date.parse("2026-11-29T04:00:00.000Z");
    for (let index = 0; index < 55; index += 1) {
      const startsAt = new Date(baseMs + index * 3_600_000);
      await addBooking({
        serviceId: service.id,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 1_800_000),
      });
    }

    const pageOne = await renderList({
      from: "2026-11-28",
      to: "2026-12-12",
      status: "confirmed",
    });

    assert.ok(pageOne.includes("Showing 1–50 of 55 matching bookings"));
    assert.ok(pageOne.includes("Next page"));
    assert.ok(!pageOne.includes("Previous page"));
    assert.ok(
      pageOne.includes(
        "/dashboard?from=2026-11-28&amp;to=2026-12-12&amp;status=confirmed&amp;page=2",
      ),
    );

    const pageTwo = await renderList({
      from: "2026-11-28",
      to: "2026-12-12",
      status: "confirmed",
      page: "2",
    });

    assert.ok(pageTwo.includes("Showing 51–55 of 55 matching bookings"));
    assert.ok(pageTwo.includes("Previous page"));
    assert.ok(!pageTwo.includes("Next page"));

    const rejectedPii = await renderList({ email: "leak@example.com" });

    assert.ok(rejectedPii.includes("Invalid booking filter"));
    assert.ok(!rejectedPii.includes("leak@example.com"));
  });
});
