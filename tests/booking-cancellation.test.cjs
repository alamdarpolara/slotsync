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
