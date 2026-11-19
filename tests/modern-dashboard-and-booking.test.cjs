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
    formData.set("showVisitorTimezoneToggle", "true");
    // Leave studioClosed, emailRemindersEnabled, and whatsappRemindersEnabled unchecked -> false!
    formData.set(
      "cancellationPolicyText",
      "Cancel at least 24 hours ahead for a full automatic refund.",
    );

    const saved = await runUpdateBusinessSettingsForm(
      settingsActions.updateBusinessSettings,
      null,
      formData,
    );
    assert.equal(saved.status, "ok");
    assert.equal(saved.data.businessName, "Atelier Horizon Global");
    assert.equal(
      saved.data.studioLocationText,
      "Suite 402, Navrangpura Design District, Ahmedabad",
    );
    assert.equal(
      saved.data.bookingBannerText,
      "Arrive 10 minutes early for complimentary espresso.",
    );
    assert.equal(saved.data.studioClosed, false);
    assert.equal(saved.data.defaultClockFormat, "12h");
    assert.equal(saved.data.minBookingNoticeMinutes, 120);
    assert.equal(saved.data.maxBookingHorizonDays, 60);
    assert.equal(saved.data.emailRemindersEnabled, false);
    assert.equal(saved.data.whatsappRemindersEnabled, false);

    // At 09:00 IST with 120m notice, slots before 11:00 IST must be withheld while 11:00+ remain open.
    const slotsOnToday = await readSlots(
      { serviceId: primaryService.id, date: "2027-08-16" },
      { now: FIXED_NOW },
    );
    assert.equal(slotsOnToday.ok, true);
    assert.equal(slotsOnToday.data.empty, null);
    const localStarts = slotsOnToday.data.slots.map(
      (s) => time.utcToLocal(KOLKATA, s.startsAt).time,
    );
    assert.ok(!localStarts.includes("09:00"));
    assert.ok(!localStarts.includes("10:30"));
    assert.ok(localStarts.includes("11:00"));

    // Verify confirmed booking .ics export carries the configured studio LOCATION.
    const apptStart = time.localToUtc(KOLKATA, "2027-08-17", "08:00").instant;
    const apptEnd = time.localToUtc(KOLKATA, "2027-08-17", "09:00").instant;
    const confirmedBooking = await addBooking({
      serviceId: primaryService.id,
      startsAt: apptStart,
      endsAt: apptEnd,
      status: "confirmed",
      customer: {
        name: "Neha Verma",
        email: "neha@example.com",
        phone: "+919811223344",
      },
    });
    const icsExport = await exportSingleBookingIcs(confirmedBooking.id, {
      now: FIXED_NOW,
    });
    assert.equal(icsExport.state, "ready");
    assert.match(
      icsExport.content,
      /LOCATION:Suite 402\\, Navrangpura Design District\\, Ahmedabad/,
    );

    // Verify disabled reminder channels withhold due reminder dispatch cleanly.
    await db.insert(schema.reminders).values({
      bookingId: confirmedBooking.id,
      type: "email",
      scheduledAt: new Date("2027-08-16T02:30:00.000Z"),
      status: "pending",
    });

    const fakeEmail = createFakeEmailProvider();
    const fakeWhatsApp = createFakeWhatsAppProvider();
    const summary = await sendDueReminders({
      now: FIXED_NOW,
      providers: {
        email: fakeEmail.provider,
        whatsapp: fakeWhatsApp.provider,
      },
    });
    assert.equal(summary.attempted, 0);
    assert.equal(fakeEmail.sent.length, 0);

    // Activate Global Temporary Studio Closure and verify readSlots() & holdSlot() refuse new slots!
    await settingsActions.updateBusinessSettings({
      businessName: "Atelier Horizon Global",
      timezone: KOLKATA,
      paymentRegion: "india",
      slotIntervalMinutes: 30,
      holdMinutes: 20,
      studioClosed: true,
      studioClosureMessage: "Closed this week for studio remodel.",
    });

    const slotsWhileClosed = await readSlots(
      { serviceId: primaryService.id, date: "2027-08-18" },
      { now: FIXED_NOW },
    );
    assert.equal(slotsWhileClosed.ok, true);
    assert.equal(slotsWhileClosed.data.empty, "closed_date");
    assert.equal(slotsWhileClosed.data.slots.length, 0);

    const holdWhileClosed = await holdSlot(
      {
        serviceId: primaryService.id,
        date: "2027-08-18",
        startsAt: time.localToUtc(KOLKATA, "2027-08-18", "11:00").instant,
        holdToken: "00000000-0000-4000-8000-000000000999",
      },
      { now: FIXED_NOW },
    );
    assert.equal(holdWhileClosed.status, "refused");
    assert.equal(holdWhileClosed.reason, "slot_not_offered");

    const settingsMarkup = await renderedMarkup({
      path: DASHBOARD_SETTINGS_PATH,
      render: () =>
        React.createElement(OwnerSettingsRoute, {
          onUpdateSettings: settingsActions.updateBusinessSettings,
          onRunMaintenanceSweeps: settingsActions.runOwnerMaintenanceSweeps,
        }),
    });
    assert.ok(settingsMarkup.includes('data-settings-posture="true"'));
    assert.ok(settingsMarkup.includes('data-studio-closure-section="true"'));
    assert.ok(settingsMarkup.includes('data-settings-category-nav="true"'));
    assert.ok(settingsMarkup.includes("Temporarily closed"));
  });

  it("removes all charts from /book and /sign-in and renders the GitHub-style green-dot 14d/30d session & booking calendar", async () => {
    // 1. Source invariant: zero Recharts / chart imports anywhere on public /book or /sign-in!
    const publicFiles = [
      ...sourcesUnder(path.join(ROOT, "src/app/book")),
      ...sourcesUnder(path.join(ROOT, "src/components/book")),
      ...sourcesUnder(path.join(ROOT, "src/app/sign-in")),
    ];
    for (const file of publicFiles) {
      const src = readSource(file);
      assert.ok(
        !src.includes("recharts"),
        `${repoRelative(file)} must not import recharts on public booking or sign-in pages`,
      );
    }

    // Seed 2 confirmed bookings inside the 30-day window so booking counts appear on the green-dot calendar.
    await addBooking({
      serviceId: primaryService.id,
      startsAt: time.localToUtc(KOLKATA, "2027-08-16", "14:00").instant,
      endsAt: time.localToUtc(KOLKATA, "2027-08-16", "15:00").instant,
      status: "confirmed",
      customer: {
        name: "Aarav Patel",
        email: "aarav@example.com",
        phone: "+919876501234",
      },
    });
    await addBooking({
      serviceId: secondaryService.id,
      startsAt: time.localToUtc(KOLKATA, "2027-08-18", "15:00").instant,
      endsAt: time.localToUtc(KOLKATA, "2027-08-18", "15:30").instant,
      status: "confirmed",
      customer: {
        name: "Diya Shah",
        email: "diya@example.com",
        phone: "+919876505678",
      },
    });

    await settingsActions.updateBusinessSettings({
      businessName: "Atelier Horizon",
      businessTagline: "Bespoke sessions with live slot intelligence",
      contactEmail: "hello@atelier.example",
      contactPhone: "+91 79 5555 0100",
      studioLocationText: "CG Road Studio, Ahmedabad",
      bookingBannerText: "Monsoon studio hours now open through September.",
      studioClosed: false,
      studioClosureMessage: "",
      timezone: KOLKATA,
      paymentRegion: "india",
      defaultClockFormat: "12h",
      slotIntervalMinutes: 30,
      holdMinutes: 15,
      minBookingNoticeMinutes: 60,
      maxBookingHorizonDays: 45,
      showBookingInsights: true,
      showVisitorTimezoneToggle: true,
      cancellationPolicyText: "Free reschedule or refund up to 24h before.",
    });

    const targetDate = "2027-08-16";
    const pageRead = await readBookingPage({
      status: "usable",
      query: { service: primaryService.id, date: targetDate },
    });
    assert.equal(pageRead.state, "slots");

    const insights = await readBookingInsights({
      services: pageRead.services,
      selectedServiceId: primaryService.id,
      date: targetDate,
      today: "2027-08-16",
      now: FIXED_NOW,
    });
    assert.ok(insights !== null);
    assert.equal(insights.forecast.length, 14);
    assert.equal(insights.days30.length, 30);
    assert.equal(insights.thirtyDaySummary.windowDays, 30);
    assert.ok(insights.thirtyDaySummary.totalSessions > 0);
    assert.equal(insights.thirtyDaySummary.bookedSessions, 1);
    assert.equal(insights.serviceSessions30d.length, 2);
    assert.equal(
      insights.serviceSessions30d.find((s) => s.id === primaryService.id)
        ?.bookings30d,
      1,
    );
    assert.equal(
      insights.serviceSessions30d.find((s) => s.id === secondaryService.id)
        ?.bookings30d,
      1,
    );

    const bookMarkup = await renderedMarkup({
      path: bookHref({ service: primaryService.id, date: targetDate }),
      render: () =>
        React.createElement(BookPage, {
          searchParams: Promise.resolve({
            service: primaryService.id,
            date: targetDate,
          }),
        }),
    });

    assert.ok(bookMarkup.includes('data-booking-workspace="true"'));
    assert.ok(bookMarkup.includes('data-smart-concierge="true"'));
    assert.ok(bookMarkup.includes('data-github-availability-calendar="true"'));
    assert.ok(bookMarkup.includes('data-booking-banner="true"'));
    assert.ok(
      bookMarkup.includes("Monsoon studio hours now open through September."),
    );
    assert.ok(bookMarkup.includes("CG Road Studio, Ahmedabad"));
    assert.ok(!bookMarkup.includes('data-booking-insights-charts="true"'));
    assert.ok(!bookMarkup.includes("recharts"));
    assert.ok(!bookMarkup.includes('style="'));

    // Verify 14 green-dot day tiles are displayed in the primary calendar grid on /book.
    const dayTileMatches = bookMarkup.match(/data-gh-day="/g) ?? [];
    assert.equal(dayTileMatches.length, 14);
    assert.ok(bookMarkup.includes("Next 30 days by session type"));

    const renderedControlCount = (
      bookMarkup.match(
        /<(?:a\b[^>]*\bhref=|button\b|input\b[^>]*type="(?!hidden")|select\b|textarea\b)/g,
      ) ?? []
    ).length;
    assert.ok(renderedControlCount >= 50);
    assertKeyboardControls(bookMarkup, visualCss.text, {
      subject: "/book GitHub green-dot calendar workspace",
      expectedCount: renderedControlCount,
    });

    // Verify /sign-in page source has zero charts, wraps <SignIn> in <Suspense>, and uses bookHref.
    const signInSource = readSource(
      path.join(ROOT, "src/app/sign-in/[[...sign-in]]/page.tsx"),
    );
    assert.ok(signInSource.includes('data-sign-in-workspace="true"'));
    assert.ok(signInSource.includes("<Suspense"));
    assert.ok(signInSource.includes("bookHref({})"));
    assert.ok(!signInSource.includes("recharts"));
    assert.ok(!signInSource.includes("style="));

    // Verify studioClosed renders the public closure banner on /book and hides open sessions.
    await settingsActions.updateBusinessSettings({
      businessName: "Atelier Horizon",
      timezone: KOLKATA,
      paymentRegion: "india",
      slotIntervalMinutes: 30,
      holdMinutes: 15,
      studioClosed: true,
      studioClosureMessage: "Taking a short festive break until Monday.",
      showBookingInsights: false,
    });

    const closedBookMarkup = await renderedMarkup({
      path: bookHref({ service: secondaryService.id, date: targetDate }),
      render: () =>
        React.createElement(BookPage, {
          searchParams: Promise.resolve({
            service: secondaryService.id,
            date: targetDate,
          }),
        }),
    });
    assert.ok(closedBookMarkup.includes('data-studio-closed-banner="true"'));
    assert.ok(
      closedBookMarkup.includes("Taking a short festive break until Monday."),
    );
    assert.ok(
      !closedBookMarkup.includes('data-github-availability-calendar="true"'),
    );
  });

  it("applies global Plus Jakarta Sans / Outfit / JetBrains Mono fonts, separates Required vs Optional settings, and colors GitHub calendar tiles by status", async () => {
    const layoutSource = readSource(path.join(ROOT, "src/app/layout.tsx"));
    const globalsCss = readSource(path.join(ROOT, "src/app/globals.css"));
    assert.ok(!layoutSource.includes("Geist"));
    assert.ok(layoutSource.includes("Plus_Jakarta_Sans"));
    assert.ok(layoutSource.includes("Outfit"));
    assert.ok(layoutSource.includes("JetBrains_Mono"));
    assert.ok(globalsCss.includes("--font-jakarta"));
    assert.ok(globalsCss.includes("--font-outfit"));
    assert.ok(globalsCss.includes("--font-jetbrains-mono"));

    const settingsMarkup = await renderedMarkup({
      path: DASHBOARD_SETTINGS_PATH,
      render: () =>
        React.createElement(OwnerSettingsRoute, {
          onUpdateSettings: settingsActions.updateBusinessSettings,
          onRunMaintenanceSweeps: settingsActions.runOwnerMaintenanceSweeps,
        }),
    });
    assert.ok(settingsMarkup.includes('data-settings-required="true"'));
    assert.ok(settingsMarkup.includes('data-settings-optional="true"'));
    assert.ok(settingsMarkup.includes("Required settings"));
    assert.ok(settingsMarkup.includes("Optional settings"));

    // Configure Sunday (weekday 0) as closed -> 2027-08-22 is "no_period" (neutral).
    await availabilityActions.updateWeeklyHours([
      { weekday: 0, hours: null },
      { weekday: 1, hours: { opens: "10:00", closes: "14:00" } },
      { weekday: 2, hours: { opens: "10:00", closes: "12:00" } },
      { weekday: 3, hours: { opens: "10:00", closes: "14:00" } },
      { weekday: 4, hours: { opens: "10:00", closes: "14:00" } },
      { weekday: 5, hours: { opens: "10:00", closes: "14:00" } },
      { weekday: 6, hours: { opens: "10:00", closes: "14:00" } },
    ]);

    // 2027-08-16 (Mon): Booked (1 confirmed, slots still open) -> green ("booked")
    await addBooking({
      serviceId: primaryService.id,
      startsAt: time.localToUtc(KOLKATA, "2027-08-16", "11:00").instant,
      endsAt: time.localToUtc(KOLKATA, "2027-08-16", "12:00").instant,
      status: "confirmed",
      customerName: "Booked Client",
      customerEmail: "booked@example.com",
      customerPhone: "+919800000001",
    });

    // 2027-08-17 (Tue, 10:00–12:00): Fully taken (both 60m hours occupied) -> distinct "taken"
    await addBooking({
      serviceId: primaryService.id,
      startsAt: time.localToUtc(KOLKATA, "2027-08-17", "10:00").instant,
      endsAt: time.localToUtc(KOLKATA, "2027-08-17", "11:00").instant,
      status: "confirmed",
      customerName: "Taken One",
      customerEmail: "taken1@example.com",
      customerPhone: "+919800000002",
    });
    await addBooking({
      serviceId: primaryService.id,
      startsAt: time.localToUtc(KOLKATA, "2027-08-17", "11:00").instant,
      endsAt: time.localToUtc(KOLKATA, "2027-08-17", "12:00").instant,
      status: "confirmed",
      customerName: "Taken Two",
      customerEmail: "taken2@example.com",
      customerPhone: "+919800000003",
    });

    // 2027-08-18 (Wed): Active live pending hold -> distinct "taken" ("taken_or_locked")
    await addBooking({
      serviceId: primaryService.id,
      startsAt: time.localToUtc(KOLKATA, "2027-08-18", "10:00").instant,
      endsAt: time.localToUtc(KOLKATA, "2027-08-18", "11:00").instant,
      status: "pending",
      holdExpiresAt: new Date(FIXED_NOW.getTime() + 15 * 60_000),
    });

    // 2027-08-19 (Thu): Only cancelled booking -> neutral ("cancelled")
    await addBooking({
      serviceId: primaryService.id,
      startsAt: time.localToUtc(KOLKATA, "2027-08-19", "10:00").instant,
      endsAt: time.localToUtc(KOLKATA, "2027-08-19", "11:00").instant,
      status: "cancelled",
      customerName: "Cancelled Client",
      customerEmail: "cancelled@example.com",
      customerPhone: "+919800000004",
    });

    const pageRead = await readBookingPage({
      status: "usable",
      query: { service: primaryService.id, date: "2027-08-16" },
    });
    const insights = await readBookingInsights({
      services: pageRead.services,
      selectedServiceId: primaryService.id,
      date: "2027-08-16",
      today: "2027-08-16",
      now: FIXED_NOW,
    });
    assert.ok(insights);

    const byDate = new Map(insights.forecast.map((d) => [d.date, d]));
    assert.equal(byDate.get("2027-08-16")?.calendarStatus, "booked");
    assert.equal(byDate.get("2027-08-16")?.dotTone, "booked");

    assert.equal(byDate.get("2027-08-17")?.calendarStatus, "taken_or_locked");
    assert.equal(byDate.get("2027-08-17")?.dotTone, "taken");

    assert.equal(byDate.get("2027-08-18")?.calendarStatus, "taken_or_locked");
    assert.equal(byDate.get("2027-08-18")?.dotTone, "taken");

    assert.equal(byDate.get("2027-08-19")?.calendarStatus, "cancelled");
    assert.equal(byDate.get("2027-08-19")?.dotTone, "neutral");

    assert.equal(byDate.get("2027-08-20")?.calendarStatus, "open");
    assert.equal(byDate.get("2027-08-20")?.dotTone, "neutral");

    assert.equal(byDate.get("2027-08-22")?.calendarStatus, "no_period");
    assert.equal(byDate.get("2027-08-22")?.dotTone, "neutral");
  });
});
