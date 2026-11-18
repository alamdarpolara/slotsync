"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const { after, before, beforeEach, describe, it } = require("node:test");

const { renderedMarkup } = require("./support/render-markup.cjs");
const {
  assertKeyboardControls,
  builtCss,
} = require("./support/accessibility-visual.cjs");
const {
  readSource,
  repoRelative,
  ROOT,
  sourcesUnder,
} = require("./support/sources.cjs");

require("./support/load-typescript.cjs").install();

const {
  addBooking,
  addService,
  availabilityActions,
  close,
  db,
  emptyEveryTable,
  resetRateLimits,
  schema,
  settingsActions,
  signInAs,
  time,
} = require("./support/harness.cjs");
const React = require("react");

const BookPage = require("@/app/book/page").default;
const {
  OwnerAvailabilityRoute,
} = require("@/components/dashboard/availability-route");
const { OwnerBookingsRoute } = require("@/components/dashboard/bookings-route");
const {
  runUpdateBusinessSettingsForm,
} = require("@/components/dashboard/settings-controls");
const { OwnerSettingsRoute } = require("@/components/dashboard/settings-route");
const {
  bookHref,
  DASHBOARD_AVAILABILITY_PATH,
  DASHBOARD_PATH,
  DASHBOARD_SETTINGS_PATH,
} = require("@/lib/links");
const { readBookingInsights } = require("@/services/booking-insights");
const { readBookingPage } = require("@/services/booking");
const { exportSingleBookingIcs } = require("@/services/bookings");
const { holdSlot } = require("@/services/hold");
const { sendDueReminders } = require("@/services/reminders/dispatch");
const {
  createFakeEmailProvider,
  createFakeWhatsAppProvider,
} = require("@/services/reminders/fake");
const { readSlots } = require("@/services/slots");

const KOLKATA = "Asia/Kolkata";
// Monday 2027-08-16 09:00 IST = 03:30 UTC
const FIXED_NOW = new Date("2027-08-16T03:30:00.000Z");

let visualCss;

before(() => {
  visualCss = builtCss(ROOT);
});

after(async () => {
  await emptyEveryTable();
  await close();
});

describe("Responsive admin console, 20-field studio settings & temporary closure, and GitHub green-dot /book calendar", () => {
  let primaryService;
  let secondaryService;

  beforeEach(async () => {
    await emptyEveryTable();
    await resetRateLimits();
    signInAs("owner");

