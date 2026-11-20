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

  it("imports @/config/clerk in a keyless production build environment without throwing EnvironmentError", () => {
    const run = spawnSync(
      process.execPath,
      [
        "-e",
        'require("./tests/support/load-typescript.cjs").install(); const clerk = require("@/config/clerk"); console.log(JSON.stringify({ configured: clerk.isClerkConfigured(), hasAppearance: Boolean(clerk.clerkAppearance) }));',
      ],
      {
        cwd: ROOT,
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          NODE_ENV: "production",
        },
        encoding: "utf8",
      },
    );

    assert.equal(run.status, 0, run.stderr);
    const parsed = JSON.parse(run.stdout.trim());
    assert.deepEqual(parsed, { configured: false, hasAppearance: true });

    assert.equal(
      isClerkConfigured({
        NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_test_YOUR_CLERK_PUBLISHABLE_KEY",
        CLERK_SECRET_KEY: "sk_test_YOUR_CLERK_SECRET_KEY",
      }),
      false,
    );
    assert.equal(
      isClerkConfigured({
        NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:
          "pk_test_ValidClerkPublishableKey123",
        CLERK_SECRET_KEY: "sk_test_ValidClerkSecretKey123",
      }),
      true,
    );
  });

  it("evaluates emailRemindersEnabled and whatsappRemindersEnabled independently during reminder dispatch", async () => {
    const now = new Date("2027-10-10T08:00:00.000Z");
    const startsAt = new Date("2027-10-11T10:00:00.000Z");
    const endsAt = new Date("2027-10-11T11:00:00.000Z");

    const bookingA = await addBooking({
      serviceId: service.id,
      startsAt,
      endsAt,
      status: "confirmed",
      customer: {
        name: "Asha Rao",
        email: "asha@example.com",
        phone: "+919876543210",
      },
    });

    await db.insert(schema.reminders).values([
      {
        bookingId: bookingA.id,
        type: "email",
        scheduledAt: new Date("2027-10-10T07:30:00.000Z"),
      },
      {
        bookingId: bookingA.id,
        type: "whatsapp",
        scheduledAt: new Date("2027-10-10T07:30:00.000Z"),
      },
    ]);

    // Email OFF, WhatsApp ON -> only WhatsApp sends.
    const savedA = await saveBusinessSettings({
      businessName: "Studio A",
      timezone: "Asia/Kolkata",
      slotIntervalMinutes: 30,
      holdMinutes: 10,
      emailRemindersEnabled: false,
      whatsappRemindersEnabled: true,
    });
    assert.equal(savedA.ok, true);

    const emailA = createFakeEmailProvider();
    const whatsappA = createFakeWhatsAppProvider();
    const sweepA = await sendDueReminders({
      now,
      channels: { email: emailA, whatsapp: whatsappA },
    });

    assert.equal(sweepA.sent, 1);
    assert.equal(sweepA.skipped, 1);
    assert.equal(emailA.sent.length, 0);
    assert.equal(whatsappA.sent.length, 1);

    // Flip: Email ON, WhatsApp OFF on a second booking -> only Email sends.
    await db.delete(schema.reminders);
    const bookingB = await addBooking({
      serviceId: service.id,
      startsAt: new Date("2027-10-12T10:00:00.000Z"),
      endsAt: new Date("2027-10-12T11:00:00.000Z"),
      status: "confirmed",
      customer: {
        name: "Rohan Verma",
        email: "rohan@example.com",
        phone: "+919876543211",
      },
    });
    await db.insert(schema.reminders).values([
      {
        bookingId: bookingB.id,
        type: "email",
        scheduledAt: new Date("2027-10-10T07:30:00.000Z"),
      },
      {
        bookingId: bookingB.id,
        type: "whatsapp",
        scheduledAt: new Date("2027-10-10T07:30:00.000Z"),
      },
    ]);

    const savedB = await saveBusinessSettings({
      businessName: "Studio A",
      timezone: "Asia/Kolkata",
      slotIntervalMinutes: 30,
      holdMinutes: 10,
      emailRemindersEnabled: true,
      whatsappRemindersEnabled: false,
    });
    assert.equal(savedB.ok, true);

    const emailB = createFakeEmailProvider();
    const whatsappB = createFakeWhatsAppProvider();
    const sweepB = await sendDueReminders({
      now,
      channels: { email: emailB, whatsapp: whatsappB },
    });

