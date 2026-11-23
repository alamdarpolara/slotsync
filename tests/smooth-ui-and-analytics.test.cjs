"use strict";

const assert = require("node:assert/strict");
const { after, before, beforeEach, describe, it } = require("node:test");

// Load render-markup first so request-scope installs Next's AsyncLocalStorage baseline first.
const { renderedMarkup } = require("./support/render-markup.cjs");

require("./support/load-typescript.cjs").install();

const path = require("node:path");
const {
  assertKeyboardControls,
  builtCss,
} = require("./support/accessibility-visual.cjs");
const {
  ROOT,
  readSource,
  repoRelative,
  sourcesInSrc,
} = require("./support/sources.cjs");
const {
  addService,
  availabilityActions,
  close,
  db,
  emptyEveryTable,
  resetRateLimits,
  schema,
  seedBusiness,
  signInAs,
} = require("./support/harness.cjs");
const React = require("react");

const BookPage = require("@/app/book/page").default;
const HomePage = require("@/app/page").default;
const { OwnerBookingsRoute } = require("@/components/dashboard/bookings-route");
const { register: registerInstrumentation } = require("@/instrumentation");
const { addDays } = require("@/lib/dates");
const { DASHBOARD_PATH, bookHref } = require("@/lib/links");
const { readOwnerBookings } = require("@/services/bookings");
const { todayIn } = require("@/services/time");

const KOLKATA = "Asia/Kolkata";
const FIXED_NOW = new Date("2027-08-10T06:00:00.000Z");

describe("smooth UI booking workspace, Edge instrumentation guard, and owner analytics summary", () => {
  const visualCss = builtCss(ROOT);
  let primaryService;
  let secondaryService;

  before(async () => {
    await emptyEveryTable();
    await seedBusiness(KOLKATA, 30);

    primaryService = await addService({
      name: "Executive Strategy Consultation",
      durationMinutes: 60,
      bufferMinutes: 0,
      price: 250000,
      currency: "INR",
    });

    secondaryService = await addService({
      name: "Express Follow-Up",
      durationMinutes: 30,
      bufferMinutes: 0,
      price: 90000,
      currency: "INR",
    });
  });

  beforeEach(async () => {
    await db.delete(schema.payments);
    await db.delete(schema.bookings);
    await db.delete(schema.dateExceptions);
    await db.delete(schema.weeklyHours);
    await resetRateLimits();
    signInAs("owner");
  });

  after(async () => {
    await emptyEveryTable();
    await close();
  });

