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

    await settingsActions.updateBusinessSettings({
      businessName: "Atelier Horizon",
      timezone: KOLKATA,
      paymentRegion: "india",
      slotIntervalMinutes: 30,
      holdMinutes: 15,
    });

    await availabilityActions.updateWeeklyHours([
      { weekday: 0, hours: { opens: "10:00", closes: "18:00" } },
      { weekday: 1, hours: { opens: "09:00", closes: "20:00" } },
      { weekday: 2, hours: { opens: "09:00", closes: "19:00" } },
      { weekday: 3, hours: { opens: "10:00", closes: "20:00" } },
      { weekday: 4, hours: { opens: "09:00", closes: "18:00" } },
      { weekday: 5, hours: { opens: "09:00", closes: "18:00" } },
      { weekday: 6, hours: { opens: "10:00", closes: "18:00" } },
    ]);

    primaryService = await addService({
      name: "Executive Architecture Session",
      description: "Deep-dive 60-minute planning consultation.",
      durationMinutes: 60,
      bufferMinutes: 0,
      price: 150000,
      currency: "INR",
    });

    secondaryService = await addService({
      name: "Express Follow-Up",
      description: "Focused 30-minute check-in.",
      durationMinutes: 30,
      bufferMinutes: 0,
      price: 75000,
      currency: "INR",
    });
  });

  it("renders responsive top admin console header, mobile drawer trigger, and high-contrast all-day studio closure badge with zero inline styles or PII leaks", async () => {
    const layoutSource = readSource(path.join(ROOT, "src/app/layout.tsx"));
    assert.ok(
      !layoutSource.includes("max-w-5xl"),
      "Root layout must not clamp full-screen pages to max-w-5xl",
    );

    const startsAt = time.localToUtc(KOLKATA, "2027-08-16", "11:00").instant;
    const endsAt = time.localToUtc(KOLKATA, "2027-08-16", "12:00").instant;
    await addBooking({
      serviceId: primaryService.id,
      startsAt,
      endsAt,
      status: "confirmed",
      customer: {
        name: "Rohan Mehta",
        email: "rohan.secret@example.com",
        phone: "+919900112233",
      },
    });

    const dashboardMarkup = await renderedMarkup({
      path: DASHBOARD_PATH,
      render: () =>
        React.createElement(OwnerBookingsRoute, {
          searchParams: Promise.resolve({}),
          readOptions: { now: FIXED_NOW },
        }),
    });

    assert.ok(dashboardMarkup.includes('data-dashboard-fullscreen="true"'));
    assert.ok(dashboardMarkup.includes('data-admin-header="true"'));
    assert.ok(
      dashboardMarkup.includes('aria-label="Owner dashboard sections"'),
    );
    assert.ok(dashboardMarkup.includes('data-today-agenda="true"'));
    assert.ok(dashboardMarkup.includes('data-analytics-charts="true"'));
    assert.ok(dashboardMarkup.includes('data-peak-heatmap="true"'));
    assert.match(dashboardMarkup, /1(?:<!-- -->)? confirmed today/);
    assert.ok(dashboardMarkup.includes("Rohan Mehta"));
    assert.ok(!dashboardMarkup.includes("rohan.secret@example.com"));
    assert.ok(!dashboardMarkup.includes("+919900112233"));
    assert.ok(!dashboardMarkup.includes('style="'));

    // Add an all-day studio closure exception and verify readable destructive badge rendering.
    const closedResult = await availabilityActions.addExceptionBlock({
      date: "2027-08-20",
      isClosed: true,
    });
    assert.equal(closedResult.status, "ok");

    const availabilityMarkup = await renderedMarkup({
      path: DASHBOARD_AVAILABILITY_PATH,
      render: () =>
        React.createElement(OwnerAvailabilityRoute, {
          onUpdateWeeklyHours: availabilityActions.updateWeeklyHours,
          onAddExceptionBlock: availabilityActions.addExceptionBlock,
          onRemoveExceptionBlock: availabilityActions.removeExceptionBlock,
        }),
    });

    assert.ok(
      availabilityMarkup.includes('data-availability-capacity-chart="true"'),
    );
    assert.ok(availabilityMarkup.includes("Studio closed all day"));
    assert.ok(!availabilityMarkup.includes('style="'));
  });

  it("saves all 20 studio settings via BusinessSettingsForm and enforces temporary studio closure, .ics LOCATION, lead-time notice, and reminder toggles", async () => {
    const formData = new FormData();
    formData.set("_settingsFormMode", "full");
    formData.set("businessName", "Atelier Horizon Global");
    formData.set(
      "businessTagline",
      "Precision scheduling & private consultations",
    );
    formData.set("contactEmail", "concierge@atelier.example");
    formData.set("contactPhone", "+91 79 4000 1200");
    formData.set(
      "studioLocationText",
      "Suite 402, Navrangpura Design District, Ahmedabad",
    );
    formData.set(
      "bookingBannerText",
      "Arrive 10 minutes early for complimentary espresso.",
    );
    formData.set(
      "studioClosureMessage",
      "Studio paused for annual acoustic calibration.",
    );
    formData.set("timezone", KOLKATA);
    formData.set("paymentRegion", "india");
    formData.set("defaultClockFormat", "12h");
    formData.set("slotIntervalMinutes", "30");
    formData.set("holdMinutes", "20");
    formData.set("minBookingNoticeMinutes", "120");
    formData.set("maxBookingHorizonDays", "60");
    formData.set("showBookingInsights", "true");
