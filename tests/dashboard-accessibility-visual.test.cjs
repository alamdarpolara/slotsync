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

const DASHBOARD_TEXT_PAIRS = [
  {
    label: "page text",
    foreground: "--foreground",
    background: "--background",
  },
  {
    label: "page muted text",
    foreground: "--muted-foreground",
    background: "--background",
  },
  {
    label: "card text",
    foreground: "--card-foreground",
    background: "--card",
  },
  {
    label: "card labels and headings",
    foreground: "--foreground",
    background: "--card",
  },
  {
    label: "card helper text",
    foreground: "--muted-foreground",
    background: "--card",
  },
  {
    label: "primary action button",
    foreground: "--primary-foreground",
    background: "--primary",
  },
  {
    label: "secondary badge and button",
    foreground: "--secondary-foreground",
    background: "--secondary",
  },
  {
    label: "destructive alert and error text on card",
    foreground: "--destructive",
    background: "--card",
  },
  {
    label: "destructive badge and cancel button",
    foreground: "--destructive-foreground",
    background: "--destructive",
  },
];

const DASHBOARD_NON_TEXT_PAIRS = [
  {
    label: "form control border on page",
    foreground: "--input",
    background: "--background",
  },
  {
    label: "form control border on card",
    foreground: "--input",
    background: "--card",
  },
  {
    label: "focus ring on page",
    foreground: "--ring",
    background: "--background",
  },
  {
    label: "focus ring on card",
    foreground: "--ring",
    background: "--card",
  },
];

