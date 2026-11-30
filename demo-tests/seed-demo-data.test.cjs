"use strict";

/**
 * Single-command Demo Data Importer & Full-Surface Verification Test
 *
 * Run with ONE command:
 *   npm run test:demo
 *
 * Imports comprehensive, date-relative dummy data covering every app state,
 * verifies SSR rendering across all public and system-admin routes, and leaves
 * all seeded records persisted in PostgreSQL for manual testing & README screenshots.
 */

const assert = require("node:assert/strict");
const Module = require("node:module");
const { after, before, describe, it } = require("node:test");

// Provide safe local fallbacks only if .env has not already set them, so SSR
// verification works out of the box on any developer machine.
process.env.OWNER_EMAIL ??= "owner@luminastudio.example";
process.env.RAZORPAY_KEY_ID ??= "rzp_test_DemoKeyId";
process.env.RAZORPAY_KEY_SECRET ??= "demo_razorpay_secret_not_real";
process.env.RAZORPAY_WEBHOOK_SECRET ??= "demo_razorpay_webhook_secret";

const { renderedMarkup } = require("../tests/support/render-markup.cjs");

require("../tests/support/load-typescript.cjs").install();

// Stub Clerk server session during offline SSR verification in demo-tests without
// importing tests/support/harness.cjs (which wipes tables on beforeEach).
const originalModuleLoad = Module._load;
const demoAuth = async () => ({ userId: "user_demo_owner" });
demoAuth.protect = async () => ({ userId: "user_demo_owner" });
Module._load = function stubClerkForDemo(request, parent, isMain) {
  if (request === "@clerk/nextjs/server") {
    return {
      auth: demoAuth,
      currentUser: async () => ({
        id: "user_demo_owner",
        emailAddresses: [
          {
            id: "email_demo_owner",
            emailAddress: process.env.OWNER_EMAIL,
          },
        ],
        primaryEmailAddressId: "email_demo_owner",
      }),
      clerkMiddleware: () => () => {},
    };
  }
  return originalModuleLoad.call(this, request, parent, isMain);
};

const React = require("react");
const { closeDb } = require("@/db");
const {
  bookHref,
  dashboardBookingDetailHref,
  holdHref,
  paymentReturnHref,
} = require("@/lib/links");
const { readBookingPage } = require("@/services/booking");
const { readBookingInsights } = require("@/services/booking-insights");
const { readOwnerBookings } = require("@/services/bookings");
const { readBookQuery } = require("@/validation/book");

const HomePage = require("@/app/page").default;
const BookPage = require("@/app/book/page").default;
const HoldPage = require("@/app/book/hold/[id]/page").default;
const ReturnPage = require("@/app/book/return/[id]/page").default;
const { OwnerBookingsRoute } = require("@/components/dashboard/bookings-route");
const {
  OwnerBookingDetailRoute,
} = require("@/components/dashboard/booking-detail-route");
const {
  OwnerAvailabilityRoute,
} = require("@/components/dashboard/availability-route");
const { OwnerServicesRoute } = require("@/components/dashboard/services-route");
const { OwnerSettingsRoute } = require("@/components/dashboard/settings-route");

const { seedComprehensiveDemoData } = require("./demo-fixtures.cjs");

const noopAction = async () => ({ status: "denied" });

describe("SlotSync single-command demo data import & full-app readiness", () => {
  let seeded = null;

  before(async () => {
    seeded = await seedComprehensiveDemoData();
  });

