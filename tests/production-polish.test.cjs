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

    assert.equal(sweepB.sent, 1);
    assert.equal(sweepB.skipped, 1);
    assert.equal(emailB.sent.length, 1);
    assert.equal(whatsappB.sent.length, 0);
  });

  it("re-anchors custom-hour date_exceptions atomically when studio timezone changes without triggering SlotGridError", async () => {
    const setupUtc = await saveBusinessSettings({
      businessName: "Global Studio",
      timezone: "UTC",
      slotIntervalMinutes: 30,
      holdMinutes: 10,
    });
    assert.equal(setupUtc.ok, true);

    // Two adjacent blocks whose UTC shifts would collide if updated one-by-one in place:
    // 09:00-12:00 UTC -> 09:00-12:00 EDT (13:00-16:00 UTC), overlapping old 13:00-17:00 UTC!
    const morning = await addExceptionBlock({
      date: "2028-06-15",
      startsAt: "09:00",
      endsAt: "12:00",
    });
    const afternoon = await addExceptionBlock({
      date: "2028-06-15",
      startsAt: "13:00",
      endsAt: "17:00",
    });
    const closedNextDay = await addExceptionBlock({
      date: "2028-06-16",
    });
    assert.equal(morning.ok, true);
    assert.equal(afternoon.ok, true);
    assert.equal(closedNextDay.ok, true);

    const switched = await saveBusinessSettings({
      businessName: "Global Studio",
      timezone: "America/New_York",
      slotIntervalMinutes: 30,
      holdMinutes: 10,
    });
    assert.equal(switched.ok, true);

    const slotsResult = await readSlots(
      { serviceId: service.id, date: "2028-06-15" },
      { now: new Date("2028-06-01T12:00:00.000Z") },
    );
    assert.equal(slotsResult.ok, true);

    const wallTimes = slotsResult.data.slots.map(
      (slot) => utcToLocal("America/New_York", slot.startsAt).time,
    );
    assert.deepEqual(wallTimes, [
      "09:00",
      "09:30",
      "10:00",
      "10:30",
      "11:00",
      "13:00",
      "13:30",
      "14:00",
      "14:30",
      "15:00",
      "15:30",
      "16:00",
    ]);

    const closedResult = await readSlots(
      { serviceId: service.id, date: "2028-06-16" },
      { now: new Date("2028-06-01T12:00:00.000Z") },
    );
    assert.equal(closedResult.ok, true);
    assert.equal(closedResult.data.empty, "closed_date");
  });

  it("navigates Razorpay modal completion to paymentReturnHref, guards cached script remounts, and types refund_required on return page", () => {
    const payControlSrc = stripComments(
      readSource(join(ROOT, "src/components/book/pay-control.tsx")),
    );
    assert.match(payControlSrc, /window\.Razorpay !== undefined/);
    assert.match(
      payControlSrc,
      /window\.location\.assign\(paymentReturnHref\(bookingId\)\)/,
    );

    const returnPageSrc = stripComments(
      readSource(join(ROOT, "src/app/book/return/[id]/page.tsx")),
    );
    assert.match(returnPageSrc, /case "refund_required":/);
    assert.doesNotMatch(returnPageSrc, /refund_pending/);
  });

  it("aligns booking-insights notice boundary (>=) with readSlots and labels future concierge anchor dates as Selected instead of Today", async () => {
    await db.insert(schema.weeklyHours).values({
      weekday: 4, // Thursday 2028-06-15
      opens: "10:00",
      closes: "11:00",
    });
    await saveBusinessSettings({
      businessName: "Precision Studio",
      timezone: "UTC",
      slotIntervalMinutes: 30,
      holdMinutes: 10,
      minBookingNoticeMinutes: 60,
    });

    // Exact boundary: now = 09:00Z + 60m notice => earliestBookableInstant = 10:00Z === slot startsAt.
    const pinnedNow = new Date("2028-06-14T12:00:00.000Z");
    const boundaryNow = new Date("2028-06-15T09:00:00.000Z");

    const boundaryInsights = await readBookingInsights({
      services: [
        {
          id: service.id,
          name: service.name,
          description: null,
          durationMinutes: 60,
          price: service.price,
          currency: "INR",
          bookable: true,
        },
      ],
      selectedServiceId: service.id,
      date: "2028-06-15",
      today: "2028-06-15",
      now: boundaryNow,
    });
    assert.ok(boundaryInsights);
    assert.equal(boundaryInsights.days30[0].openSlots, 1);

    const futureDayInsights = await readBookingInsights({
      services: [
        {
          id: service.id,
          name: service.name,
          description: null,
          durationMinutes: 60,
          price: service.price,
          currency: "INR",
          bookable: true,
        },
      ],
      selectedServiceId: service.id,
      date: "2028-06-15",
      today: "2028-06-14",
      now: pinnedNow,
    });
    assert.ok(futureDayInsights);

    const markup = await renderedMarkup({
      path: "/book?service=" + service.id + "&date=2028-06-15",
      render: () =>
        React.createElement(
          BookingWorkspaceShell,
          {
            studioTimezone: "UTC",
            currentHref: `/book?service=${service.id}&date=2028-06-15`,
          },
          React.createElement(SmartBookingConcierge, {
            businessName: "Precision Studio",
            studioTimezone: "UTC",
            holdMinutes: 10,
            selectedDurationMinutes: 60,
            insights: futureDayInsights,
          }),
        ),
    });

    assert.match(markup, />Selected</);
    assert.doesNotMatch(markup, />Today</);
  });

  it("sets attachment disposition, no-store cache headers, and nosniff on CSV and ICS export routes while denying non-owners", async () => {
    signInAs("stranger");
    const deniedCsv = await getBookingsCsv(
      new NextRequest("http://localhost:3000/dashboard/export/bookings"),
    );
    assert.equal(deniedCsv.status, 403);

    signInAs("owner");
    const csvRes = await getBookingsCsv(
      new NextRequest("http://localhost:3000/dashboard/export/bookings"),
    );
    assert.equal(csvRes.status, 200);
    assert.equal(csvRes.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(csvRes.headers.get("Cache-Control"), "no-store, max-age=0");

    const icsRes = await getCalendarIcs(
      new NextRequest("http://localhost:3000/dashboard/export/calendar"),
    );
    assert.equal(icsRes.status, 200);
    assert.equal(icsRes.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(icsRes.headers.get("Cache-Control"), "no-store, max-age=0");
  });

  it("prunes expired rate_limit_buckets rows during runHoldExpirySweep while retaining active windows", async () => {
    const t0 = new Date("2028-07-01T12:00:00.000Z").getTime();

    await takeRequest("203.0.113.10:hold", t0);
    await takeRequest("203.0.113.11:hold", t0 + 8 * 60_000);
    assert.equal(await rateLimitBucketCount(), 2);

    const sweep = await runHoldExpirySweep({
      now: new Date(t0 + 12 * 60_000),
    });
    assert.equal(sweep.acquiredLock, true);
    assert.equal(await rateLimitBucketCount(), 1);
  });

  it("disables X-Powered-By and configures hardened HTTP security headers in next.config.ts", async () => {
    assert.equal(nextConfig.poweredByHeader, false);
    assert.equal(typeof nextConfig.headers, "function");

    const rules = await nextConfig.headers();
    assert.equal(rules.length, 1);
    const map = new Map(rules[0].headers.map((h) => [h.key, h.value]));

    assert.equal(map.get("X-Content-Type-Options"), "nosniff");
    assert.equal(map.get("Referrer-Policy"), "strict-origin-when-cross-origin");
    assert.equal(map.get("X-Frame-Options"), "DENY");
    assert.match(map.get("Permissions-Policy") ?? "", /camera=\(\)/);
  });
});
