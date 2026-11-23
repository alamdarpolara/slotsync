"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { mkdtempSync, readFileSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { after, before, beforeEach, describe, it } = require("node:test");

// Load render-markup first so request-scope installs Next's AsyncLocalStorage baseline first.
const {
  attributeOf,
  renderedMarkup,
  tagsOf,
} = require("./support/render-markup.cjs");
const { inActionScope } = require("./support/request-scope.cjs");

require("./support/load-typescript.cjs").install();

// Configure scripted Razorpay + Stripe credentials before `@/config/env` resolves.
const { createRazorpayScript } = require("./support/razorpay-provider.cjs");
const { createStripeScript } = require("./support/stripe-provider.cjs");

const {
  addBooking,
  addService,
  close,
  db,
  emptyEveryTable,
  resetRateLimits,
  schema,
  serviceActions,
  settingsActions,
  signInAs,
} = require("./support/harness.cjs");
const React = require("react");

const { OwnerSettingsRoute } = require("@/components/dashboard/settings-route");
const {
  runUpdateBusinessSettingsForm,
} = require("@/components/dashboard/settings-controls");
const { OwnerServicesRoute } = require("@/components/dashboard/services-route");
const {
  runCreateServiceForm,
} = require("@/components/dashboard/services-controls");
const { payNoticeCopyFor } = require("@/components/book/state-copy");
const {
  inferPaymentRegionFromCurrencies,
  resolveServiceCurrencyForRegion,
} = require("@/config/booking");
const {
  DASHBOARD_SERVICES_PATH,
  DASHBOARD_SETTINGS_PATH,
} = require("@/lib/links");
const { placeOrder } = require("@/services/payments/orders");
const { readOwnerSettings } = require("@/services/settings");

const FIXED_NOW = new Date("2027-09-14T08:00:00.000Z");
const HOLD_STARTS_AT = new Date("2027-09-15T10:00:00.000Z");
const HOLD_ENDS_AT = new Date("2027-09-15T11:00:00.000Z");

const CUSTOMER = {
  customerName: "Ananya Desai",
  customerEmail: "ananya@example.com",
  customerPhone: "+91 98765 43210",
};

function settingsFormData({
  businessName = "SlotSync Studio",
  timezone = "Asia/Kolkata",
  paymentRegion = "india",
  slotIntervalMinutes = "30",
  holdMinutes = "15",
  confirmBookedServiceCurrencyChange = false,
} = {}) {
  const form = new FormData();
  form.set("businessName", businessName);
  form.set("timezone", timezone);
  form.set("paymentRegion", paymentRegion);
  form.set("slotIntervalMinutes", String(slotIntervalMinutes));
  form.set("holdMinutes", String(holdMinutes));
  if (confirmBookedServiceCurrencyChange) {
    form.set("confirmBookedServiceCurrencyChange", "true");
  }
  return form;
}

