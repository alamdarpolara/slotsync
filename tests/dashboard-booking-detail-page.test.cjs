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

