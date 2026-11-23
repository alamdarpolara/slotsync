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

  it("aggregates timezone-aware daily settled revenue, funnel conversion, top services, and peak-hour heatmap with zero PII", async () => {
    // 2027-08-12 is a Thursday in Asia/Kolkata (+05:30).
    // 04:00Z -> 09:30 IST ("morning" 08–11 band, weekday 4 = Thu)
    // 09:00Z -> 14:30 IST ("afternoon" 14–17 band, weekday 4 = Thu)
    const [
      confirmedMorning,
      confirmedAfternoon,
      pendingEvening,
      cancelledRefund,
    ] = await db
      .insert(schema.bookings)
      .values([
        {
          serviceId: primaryService.id,
          startsAt: new Date("2027-08-12T04:00:00.000Z"),
          endsAt: new Date("2027-08-12T05:00:00.000Z"),
          status: "confirmed",
          customerName: "Ananya Rao",
          customerEmail: "ananya.secret@example.com",
          customerPhone: "+919811112222",
        },
        {
          serviceId: secondaryService.id,
          startsAt: new Date("2027-08-12T09:00:00.000Z"),
          endsAt: new Date("2027-08-12T09:30:00.000Z"),
          status: "confirmed",
          customerName: "Vikram Patel",
          customerEmail: "vikram.secret@example.com",
          customerPhone: "+919833334444",
        },
        {
          serviceId: primaryService.id,
          startsAt: new Date("2027-08-13T12:00:00.000Z"),
          endsAt: new Date("2027-08-13T13:00:00.000Z"),
          status: "pending",
          holdExpiresAt: new Date("2027-08-10T06:20:00.000Z"),
        },
        {
          serviceId: primaryService.id,
          startsAt: new Date("2027-08-14T05:00:00.000Z"),
          endsAt: new Date("2027-08-14T06:00:00.000Z"),
          status: "cancelled",
          customerName: "Neha Kulkarni",
          customerEmail: "neha.secret@example.com",
          customerPhone: "+919855556666",
        },
      ])
      .returning();

    await db.insert(schema.payments).values([
      {
        bookingId: confirmedMorning.id,
        provider: "razorpay",
        providerOrderId: "order_analytics_1",
        providerPaymentId: "pay_analytics_1",
        amount: 250000,
        currency: "INR",
        status: "captured",
        refundRequired: false,
      },
      {
        bookingId: confirmedAfternoon.id,
        provider: "razorpay",
        providerOrderId: "order_analytics_2",
        providerPaymentId: "pay_analytics_2",
        amount: 90000,
        currency: "INR",
        status: "captured",
        refundRequired: false,
      },
      // Cancelled booking awaiting refund must NOT count toward net settled revenue.
      {
        bookingId: cancelledRefund.id,
        provider: "razorpay",
        providerOrderId: "order_analytics_3",
        providerPaymentId: "pay_analytics_3",
        amount: 250000,
        currency: "INR",
        status: "captured",
        refundRequired: true,
      },
      {
        bookingId: pendingEvening.id,
        provider: "razorpay",
        providerOrderId: "order_analytics_4",
        amount: 250000,
        currency: "INR",
        status: "created",
        refundRequired: false,
      },
    ]);

    const read = await readOwnerBookings(
      { from: "2027-08-10", to: "2027-08-16" },
      { now: FIXED_NOW },
    );
    assert.equal(read.state, "ready");

    const { analytics } = read;
    assert.equal(analytics.primaryCurrency, "INR");
    assert.equal(analytics.dailySeries.length, 7);

    const aug12 = analytics.dailySeries.find((pt) => pt.date === "2027-08-12");
    assert.ok(aug12);
    assert.equal(aug12.confirmedCount, 2);
    assert.equal(aug12.settledMinorUnits, 340000);

    assert.deepEqual(analytics.statusBreakdown, {
      confirmedCount: 2,
      pendingCount: 1,
      cancelledCount: 1,
      expiredCount: 0,
      totalWindowCount: 4,
      conversionRatePct: 50,
    });

    assert.equal(analytics.topServices.length, 2);
    assert.equal(
      analytics.topServices[0].serviceName,
      "Executive Strategy Consultation",
    );
    assert.equal(analytics.topServices[0].confirmedCount, 1);
    assert.equal(analytics.topServices[0].settledMinorUnits, 250000);

    const morningBand = analytics.peakHeatmap.bands.find(
      (band) => band.id === "morning",
    );
    const afternoonBand = analytics.peakHeatmap.bands.find(
      (band) => band.id === "afternoon",
    );
    const eveningBand = analytics.peakHeatmap.bands.find(
      (band) => band.id === "evening",
    );
    // Thursday (index 4): 09:30 IST and 14:30 IST; Friday (index 5): 17:30 IST.
    assert.equal(morningBand.countsByWeekday[4], 1);
    assert.equal(afternoonBand.countsByWeekday[4], 1);
    assert.equal(eveningBand.countsByWeekday[5], 1);

    // Analytics payload must never contain customer PII.
    const serializedAnalytics = JSON.stringify(analytics);
    assert.ok(!serializedAnalytics.includes("Ananya"));
    assert.ok(!serializedAnalytics.includes("ananya.secret@example.com"));
    assert.ok(!serializedAnalytics.includes("+919811112222"));

    // SSR dashboard markup renders analytics cards & peak-hour heatmap without inline styles or leaked email/phone.
    const dashboardMarkup = await renderedMarkup({
      path: DASHBOARD_PATH,
      render: () =>
        React.createElement(OwnerBookingsRoute, {
          searchParams: Promise.resolve({
            from: "2027-08-10",
            to: "2027-08-16",
          }),
          readOptions: { now: FIXED_NOW },
        }),
    });
    assert.ok(dashboardMarkup.includes('data-analytics-charts="true"'));
    assert.ok(dashboardMarkup.includes('data-peak-heatmap="true"'));
    assert.ok(!dashboardMarkup.includes('style="'));
    assert.ok(!dashboardMarkup.includes("ananya.secret@example.com"));
    assert.ok(!dashboardMarkup.includes("+919811112222"));
  });

  it("renders the interactive landing preview and 3-panel /book workspace with accessible focus rings", async () => {
    await availabilityActions.updateWeeklyHours([
      { weekday: 0, hours: { opens: "09:00", closes: "18:00" } },
      { weekday: 1, hours: { opens: "09:00", closes: "18:00" } },
      { weekday: 2, hours: { opens: "09:00", closes: "18:00" } },
      { weekday: 3, hours: { opens: "09:00", closes: "18:00" } },
      { weekday: 4, hours: { opens: "09:00", closes: "18:00" } },
      { weekday: 5, hours: { opens: "09:00", closes: "18:00" } },
      { weekday: 6, hours: { opens: "09:00", closes: "18:00" } },
    ]);

    const landingMarkup = await renderedMarkup({
      path: "/",
      render: () => React.createElement(HomePage),
    });
    assert.ok(landingMarkup.includes("Interactive flow preview"));
    assertKeyboardControls(landingMarkup, visualCss.text, {
      subject: "/ landing interactive preview",
      expectedCount: 15,
    });

    const futureDate = addDays(todayIn(KOLKATA), 7);
    const bookMarkup = await renderedMarkup({
      path: bookHref({ service: primaryService.id, date: futureDate }),
      render: () =>
        React.createElement(BookPage, {
          searchParams: Promise.resolve({
            service: primaryService.id,
            date: futureDate,
          }),
        }),
    });

    assert.ok(bookMarkup.includes('aria-label="Booking progress"'));
    assert.ok(bookMarkup.includes('aria-label="Next month"'));
    assert.ok(bookMarkup.includes('aria-current="date"'));
    assert.ok(bookMarkup.includes('aria-label="Clock format"'));
    const slotCount = (bookMarkup.match(/<form /g) ?? []).length;
    assert.ok(slotCount > 0, "expected at least one bookable slot form");
  });

  it("skips Node-only background job imports when NEXT_RUNTIME is edge", async () => {
    const previousRuntime = process.env.NEXT_RUNTIME;
    process.env.NEXT_RUNTIME = "edge";
    try {
      await assert.doesNotReject(() => registerInstrumentation());
    } finally {
      if (previousRuntime === undefined) {
        delete process.env.NEXT_RUNTIME;
      } else {
        process.env.NEXT_RUNTIME = previousRuntime;
      }
    }
  });

  it("ensures no Server Component imports plain helper functions from a 'use client' module", () => {
    const allSources = sourcesInSrc();
    const clientRelPaths = new Set();

    for (const file of allSources) {
      const src = readSource(file);
      if (/^\s*["']use client["']/.test(src)) {
        clientRelPaths.add(repoRelative(file));
      }
    }

    const violations = [];

    for (const file of allSources) {
      const rel = repoRelative(file);
      if (clientRelPaths.has(rel)) {
        continue;
      }

      const src = readSource(file);
      const importRegex =
        /import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+["']([^"']+)["']/g;
      let match;

      while ((match = importRegex.exec(src)) !== null) {
        if (match[0].startsWith("import type")) {
          continue;
        }

        const specifier = match[2];
        const baseTarget = specifier.startsWith("@/")
          ? path.posix.join("src", specifier.slice(2))
          : specifier.startsWith(".")
            ? path.posix.normalize(
                path.posix.join(path.posix.dirname(rel), specifier),
              )
            : null;
        if (!baseTarget) {
          continue;
        }

        const matchedClient = ["", ".ts", ".tsx"]
          .map((ext) => `${baseTarget}${ext}`)
          .find((candidate) => clientRelPaths.has(candidate));
        if (!matchedClient) {
          continue;
        }

        const namedSpecifiers = match[1]
          .split(",")
          .map((token) => token.trim())
          .filter(Boolean)
          .filter((token) => !token.startsWith("type "));

        for (const named of namedSpecifiers) {
          const exportedName = named.split(/\s+as\s+/)[0].trim();
          // Only PascalCase React Component exports may cross a Server -> Client import boundary.
          if (!/^[A-Z]/.test(exportedName)) {
            violations.push(`${rel} -> ${matchedClient} (${exportedName})`);
          }
        }
      }
    }

    assert.deepEqual(violations, []);
  });
});
