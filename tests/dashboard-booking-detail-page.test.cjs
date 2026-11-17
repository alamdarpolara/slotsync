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
