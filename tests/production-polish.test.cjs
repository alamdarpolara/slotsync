"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { join } = require("node:path");
const { after, before, beforeEach, describe, it } = require("node:test");

const { renderedMarkup } = require("./support/render-markup.cjs");

require("./support/load-typescript.cjs").install();

const React = require("react");
const { NextRequest } = require("next/server");

const {
  addBooking,
  addService,
  close,
  db,
  emptyEveryTable,
  resetRateLimits,
  schema,
  seedBusiness,
  signInAs,
} = require("./support/harness.cjs");
const { ROOT, readSource, stripComments } = require("./support/sources.cjs");

const { isClerkConfigured } = require("@/config/env");
const { rateLimitBucketCount, takeRequest } = require("@/proxy");
const {
  GET: getBookingsCsv,
} = require("@/app/dashboard/export/bookings/route");
const {
  GET: getCalendarIcs,
} = require("@/app/dashboard/export/calendar/route");
const {
  SmartBookingConcierge,
} = require("@/components/book/booking-concierge");
const {
  BookingWorkspaceShell,
} = require("@/components/book/slot-picker-client");
const { addExceptionBlock } = require("@/services/availability");
const { readBookingInsights } = require("@/services/booking-insights");
const { runHoldExpirySweep } = require("@/services/jobs");
const { sendDueReminders } = require("@/services/reminders/dispatch");
const {
  createFakeEmailProvider,
  createFakeWhatsAppProvider,
} = require("@/services/reminders/fake");
const { saveBusinessSettings } = require("@/services/settings");
const { readSlots } = require("@/services/slots");
const { utcToLocal } = require("@/services/time");
const nextConfig = require("../next.config.ts").default;

describe("final production polish & regression suite", () => {
  let service;

  before(async () => {
    await emptyEveryTable();
    await seedBusiness("Asia/Kolkata", 30);
    service = await addService({
      name: "Consultation",
      durationMinutes: 60,
      bufferMinutes: 0,
      price: 150000,
      currency: "INR",
    });
  });

  beforeEach(async () => {
    await db.delete(schema.payments);
    await db.delete(schema.reminders);
    await db.delete(schema.webhookEvents);
    await db.delete(schema.bookings);
    await db.delete(schema.dateExceptions);
    await db.delete(schema.weeklyHours);
    await db.delete(schema.businessSettings);
    await resetRateLimits();
    await seedBusiness("Asia/Kolkata", 30);
    signInAs("owner");
  });

  after(async () => {
    await emptyEveryTable();
    await close();
  });

