"use strict";

const assert = require("node:assert/strict");
const { after, before, beforeEach, describe, it } = require("node:test");

// Load render-markup first so request-scope installs Next's AsyncLocalStorage baseline first.
const {
  attributeOf,
  renderedMarkup,
  tagsOf,
} = require("./support/render-markup.cjs");

require("./support/load-typescript.cjs").install();

const {
  assertKeyboardControls,
  assertNonTextPairs,
  assertTextPairs,
  builtCss,
} = require("./support/accessibility-visual.cjs");
const {
  addService,
  availabilityActions,
  bookingActions,
  close,
  db,
  emptyEveryTable,
  resetRateLimits,
  schema,
  seedBusiness,
  serviceActions,
  signInAs,
} = require("./support/harness.cjs");
const React = require("react");

const { OwnerBookingsRoute } = require("@/components/dashboard/bookings-route");
const {
  OwnerBookingDetailRoute,
} = require("@/components/dashboard/booking-detail-route");
const {
  OwnerAvailabilityRoute,
} = require("@/components/dashboard/availability-route");
const { OwnerServicesRoute } = require("@/components/dashboard/services-route");
const { OwnerSettingsRoute } = require("@/components/dashboard/settings-route");
const settingsActions = require("@/app/dashboard/actions/settings");
const DashboardNotFound = require("@/app/dashboard/not-found").default;
const BookingDetailNotFound =
  require("@/app/dashboard/bookings/[id]/not-found").default;
const BookingDetailError =
  require("@/app/dashboard/bookings/[id]/error").default;
const AvailabilityNotFound =
  require("@/app/dashboard/availability/not-found").default;
const AvailabilityError = require("@/app/dashboard/availability/error").default;
const ServicesNotFound = require("@/app/dashboard/services/not-found").default;
const ServicesError = require("@/app/dashboard/services/error").default;
const SettingsNotFound = require("@/app/dashboard/settings/not-found").default;
const SettingsError = require("@/app/dashboard/settings/error").default;
const {
  DASHBOARD_AVAILABILITY_PATH,
  DASHBOARD_PATH,
  DASHBOARD_SERVICES_PATH,
  DASHBOARD_SETTINGS_PATH,
  dashboardBookingDetailHref,
} = require("@/lib/links");

const visualCss = builtCss(process.cwd());
const KOLKATA = "Asia/Kolkata";
const FIXED_NOW = new Date("2027-08-10T04:00:00.000Z");

