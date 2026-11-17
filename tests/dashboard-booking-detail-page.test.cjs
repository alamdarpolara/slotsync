"use strict";

const assert = require("node:assert/strict");
const { after, before, beforeEach, describe, it } = require("node:test");

// Load render-markup first so request-scope installs Next's AsyncLocalStorage baseline first.
const {
  attributeOf,
  renderedMarkup,
  tagsOf,
} = require("./support/render-markup.cjs");
const { inActionScope } = require("./support/request-scope.cjs");

require("./support/load-typescript.cjs").install();

const { createRazorpayScript } = require("./support/razorpay-provider.cjs");

const {
  OWNER_AREA_PATH,
  addService,
  bookingActions,
  clearRevalidated,
  close,
  db,
  emptyEveryTable,
  resetRateLimits,
  revalidated,
  schema,
  seedBusiness,
  signInAs,
} = require("./support/harness.cjs");
const React = require("react");

const {
  OwnerBookingDetailRoute,
} = require("@/components/dashboard/booking-detail-route");
const {
  runCancelBookingForm,
  runRetryBookingRefundForm,
} = require("@/components/dashboard/booking-detail-controls");
const BookingDetailNotFound =
  require("@/app/dashboard/bookings/[id]/not-found").default;
const { dashboardBookingDetailHref, DASHBOARD_PATH } = require("@/lib/links");

const KOLKATA = "Asia/Kolkata";
const ABSENT_ID = "00000000-0000-4000-8000-000000000000";

const isSignInRedirect = (error) =>
  String(error?.digest ?? "").startsWith("NEXT_REDIRECT") &&
  String(error?.digest ?? "").includes("/sign-in");

const isNotFound = (error) =>
  String(error?.digest ?? "") === "NEXT_HTTP_ERROR_FALLBACK;404";

let service;

async function scriptedRazorpay(run) {
  const script = createRazorpayScript();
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

async function renderDetail(id) {
  const path =
    typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id)
      ? dashboardBookingDetailHref(id)
      : `/dashboard/bookings/${encodeURIComponent(String(id))}`;

  return renderedMarkup({
    path,
    render: () =>
      React.createElement(OwnerBookingDetailRoute, {
        params: Promise.resolve({ id: String(id) }),
        onCancel: bookingActions.cancelBooking,
        onRetryRefund: bookingActions.retryBookingRefund,
      }),
  });
}

function extractHiddenBookingIds(markup) {
  return tagsOf(markup, "input")
    .filter(
      (tag) =>
        attributeOf(tag, "type") === "hidden" &&
        attributeOf(tag, "name") === "bookingId",
    )
    .map((tag) => attributeOf(tag, "value"));
}

describe("owner booking detail page (/dashboard/bookings/[id])", () => {
  before(async () => {
    await emptyEveryTable();
    await seedBusiness(KOLKATA, 30);
    service = await addService({
      name: "Deep Tissue Session",
      durationMinutes: 60,
      bufferMinutes: 15,
      price: 150000,
      currency: "INR",
    });
  });

  beforeEach(async () => {
    await db.delete(schema.payments);
    await db.delete(schema.bookings);
    await resetRateLimits();
    clearRevalidated();
    signInAs("owner");
  });

  after(async () => {
    await emptyEveryTable();
    await close();
  });

  it("enforces requireOwner() before UUID parsing or booking lookup so signed-out and stranger callers learn nothing", async () => {
    const [seeded] = await db
      .insert(schema.bookings)
      .values({
        serviceId: service.id,
        startsAt: new Date("2027-08-12T04:00:00.000Z"),
        endsAt: new Date("2027-08-12T05:00:00.000Z"),
        status: "confirmed",
        customerName: "Private Client",
        customerEmail: "private.client@example.com",
        customerPhone: "+919899991111",
      })
      .returning();

    signInAs("signed-out");
    await assert.rejects(() => renderDetail("not-a-uuid"), isSignInRedirect);
    await assert.rejects(() => renderDetail(seeded.id), isSignInRedirect);

    signInAs("stranger");
    const strangerInvalid = await renderDetail("not-a-uuid");
    assert.ok(strangerInvalid.includes("Not the owner"));

    const strangerReal = await renderDetail(seeded.id);
    assert.ok(strangerReal.includes("Not the owner"));
    assert.ok(!strangerReal.includes("Private Client"));
    assert.ok(!strangerReal.includes("private.client@example.com"));
    assert.ok(!strangerReal.includes("+919899991111"));
  });

  it("triggers the segment not-found boundary for malformed or unknown booking IDs once owner auth succeeds", async () => {
    await assert.rejects(() => renderDetail("not-a-uuid"), isNotFound);
    await assert.rejects(() => renderDetail(ABSENT_ID), isNotFound);

    const notFoundMarkup = await renderedMarkup({
      path: `/dashboard/bookings/${ABSENT_ID}`,
      render: () => React.createElement(BookingDetailNotFound),
    });

    assert.equal(tagsOf(notFoundMarkup, "h1").length, 1);
    assert.ok(notFoundMarkup.includes("Booking not found"));
    assert.ok(
      tagsOf(notFoundMarkup, "a").some(
        (tag) => attributeOf(tag, "href") === DASHBOARD_PATH,
      ),
    );
  });

  it("renders full customer PII on the detail view only, keeps hrefs and logs PII-free, and shows only eligible controls", async () => {
    const logged = [];
    const origLog = console.log;
    const origInfo = console.info;
    const origWarn = console.warn;
    const origError = console.error;
    const capture = (...args) => logged.push(args.map(String).join(" "));
    console.log = capture;
    console.info = capture;
    console.warn = capture;
    console.error = capture;

    try {
      // 2027-08-12 04:00 UTC -> 09:30–10:30 Asia/Kolkata.
      const [booking] = await db
        .insert(schema.bookings)
        .values({
          serviceId: service.id,
          startsAt: new Date("2027-08-12T04:00:00.000Z"),
          endsAt: new Date("2027-08-12T05:00:00.000Z"),
          status: "confirmed",
          customerName: "Rohan Deshmukh",
          customerEmail: "rohan.deshmukh@example.com",
          customerPhone: "+919812345678",
        })
        .returning();

      await db.insert(schema.payments).values({
        bookingId: booking.id,
        provider: "razorpay",
        providerOrderId: "order_detail_1",
        providerPaymentId: "pay_detail_1",
        amount: 150000,
        currency: "INR",
        status: "captured",
        refundRequired: false,
      });

      const markup = await renderDetail(booking.id);

      assert.equal(tagsOf(markup, "h1").length, 1);
      assert.ok(markup.includes("Deep Tissue Session"));
      assert.ok(markup.includes("09:30–10:30"));
      assert.ok(markup.includes("Asia/Kolkata"));

      // Full customer PII appears in the authenticated owner detail markup.
      assert.ok(markup.includes("Rohan Deshmukh"));
      assert.ok(markup.includes("rohan.deshmukh@example.com"));
      assert.ok(markup.includes("+919812345678"));

      // Zero PII in any anchor href and zero PII in console output.
      for (const anchorTag of tagsOf(markup, "a")) {
        const href = attributeOf(anchorTag, "href") ?? "";
        assert.ok(!href.includes("Rohan"));
        assert.ok(!href.includes("rohan.deshmukh@example.com"));
        assert.ok(!href.includes("+919812345678"));
      }
      const combinedLogs = logged.join("\n");
      assert.ok(!combinedLogs.includes("Rohan Deshmukh"));
      assert.ok(!combinedLogs.includes("rohan.deshmukh@example.com"));
      assert.ok(!combinedLogs.includes("+919812345678"));

      // Confirmed booking with no refund required: live Cancel form only, zero Retry Refund form.
      assert.ok(markup.includes("data-booking-cancel-form"));
      assert.ok(!markup.includes("data-booking-retry-refund-form"));
      assert.ok(!markup.includes('data-refund-required="true"'));
      assert.deepEqual(extractHiddenBookingIds(markup), [booking.id]);
    } finally {
      console.log = origLog;
      console.info = origInfo;
      console.warn = origWarn;
      console.error = origError;
    }
  });

  it("wires live Cancel booking and Retry refund forms to server actions and leaves zero dead controls once settled", async () => {
    const [booking] = await db
      .insert(schema.bookings)
      .values({
        serviceId: service.id,
        startsAt: new Date("2027-08-14T06:00:00.000Z"),
        endsAt: new Date("2027-08-14T07:00:00.000Z"),
        status: "confirmed",
        customerName: "Sana Sheikh",
        customerEmail: "sana.sheikh@example.com",
        customerPhone: "+919800001234",
      })
      .returning();

    await db.insert(schema.payments).values({
      bookingId: booking.id,
      provider: "razorpay",
      providerOrderId: "order_detail_live",
      providerPaymentId: "pay_detail_live",
      amount: 150000,
      currency: "INR",
      status: "captured",
      refundRequired: false,
    });

    const initialMarkup = await renderDetail(booking.id);
    const [cancelHiddenId] = extractHiddenBookingIds(initialMarkup);
    assert.equal(cancelHiddenId, booking.id);

    // Step 1: submit Cancel booking form while provider refund fails -> cancelled + refund_required.
    const cancelFormData = new FormData();
    cancelFormData.set("bookingId", cancelHiddenId);

    await scriptedRazorpay(async ({ script }) => {
      script.script("unavailable");
      const { result: cancelOutcome } = await inActionScope(
        { path: dashboardBookingDetailHref(booking.id) },
        () =>
          runCancelBookingForm(
            bookingActions.cancelBooking,
            null,
            cancelFormData,
          ),
      );
      assert.equal(cancelOutcome.status, "ok");
      assert.equal(cancelOutcome.data.bookingStatus, "cancelled");
      assert.equal(cancelOutcome.data.refund.status, "failed");
    });
    assert.deepEqual(revalidated, [OWNER_AREA_PATH]);

    // Re-render: Cancel button is gone, Refund required badge + live Retry refund form are shown.
    const refundRequiredMarkup = await renderDetail(booking.id);
    assert.ok(refundRequiredMarkup.includes('data-refund-required="true"'));
    assert.ok(!refundRequiredMarkup.includes("data-booking-cancel-form"));
    assert.ok(refundRequiredMarkup.includes("data-booking-retry-refund-form"));
    const [retryHiddenId] = extractHiddenBookingIds(refundRequiredMarkup);
    assert.equal(retryHiddenId, booking.id);

    // Step 2: submit Retry refund form when provider recovers -> refunded + zero action controls left.
    clearRevalidated();
    const retryFormData = new FormData();
    retryFormData.set("bookingId", retryHiddenId);

    await scriptedRazorpay(async () => {
      const { result: retryOutcome } = await inActionScope(
        { path: dashboardBookingDetailHref(booking.id) },
        () =>
          runRetryBookingRefundForm(
            bookingActions.retryBookingRefund,
            null,
            retryFormData,
          ),
      );
      assert.equal(retryOutcome.status, "ok");
      assert.equal(retryOutcome.data.refund.status, "refunded");
    });
    assert.deepEqual(revalidated, [OWNER_AREA_PATH]);

    const settledMarkup = await renderDetail(booking.id);
    assert.ok(!settledMarkup.includes('data-refund-required="true"'));
    assert.ok(!settledMarkup.includes("data-booking-cancel-form"));
    assert.ok(!settledMarkup.includes("data-booking-retry-refund-form"));
    assert.equal(tagsOf(settledMarkup, "form").length, 0);
    assert.equal(
      tagsOf(settledMarkup, "button").filter(
        (tag) =>
          !tag.includes("data-copy-button") &&
          !tag.includes("data-shell-utility"),
      ).length,
      0,
    );
    assert.ok(settledMarkup.includes("Refunded"));
    assert.ok(settledMarkup.includes("rfnd_"));
  });
});
