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

function assertSingleHeadingAndLabels(markup, expectedLabelCount, subject) {
  assert.equal(tagsOf(markup, "h1").length, 1, `${subject}: single h1`);

  const labels = tagsOf(markup, "label");
  assert.equal(
    labels.length,
    expectedLabelCount,
    `${subject}: expected ${expectedLabelCount} labels`,
  );

  const labelTargets = labels.map((tag) => {
    const target = attributeOf(tag, "for");
    assert.ok(target, `${subject}: label missing for attribute: ${tag}`);
    return target;
  });

  const fieldControls = [
    ...tagsOf(markup, "input").filter(
      (tag) => attributeOf(tag, "type") !== "hidden",
    ),
    ...tagsOf(markup, "select"),
    ...tagsOf(markup, "textarea"),
  ];

  assert.equal(
    fieldControls.length,
    expectedLabelCount,
    `${subject}: non-hidden field count matches labels`,
  );

  const controlIds = fieldControls.map((tag) => {
    const id = attributeOf(tag, "id");
    assert.ok(id, `${subject}: field missing id attribute: ${tag}`);
    return id;
  });

  assert.equal(
    new Set(controlIds).size,
    controlIds.length,
    `${subject}: unique field ids`,
  );
  assert.deepEqual(
    [...labelTargets].sort(),
    [...controlIds].sort(),
    `${subject}: every label for matches one field id`,
  );
}

describe("visual, contrast, heading, label, and keyboard accessibility across all /dashboard routes", () => {
  let baseService;

  before(async () => {
    await emptyEveryTable();
    await seedBusiness(KOLKATA, 30);
    baseService = await addService({
      name: "Accessibility Consultation",
      durationMinutes: 60,
      bufferMinutes: 15,
      price: 120000,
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

  it("verifies dark and light WCAG AA contrast ratios for every token pair used in the owner dashboard", () => {
    const textRatios = assertTextPairs(
      visualCss.palettes,
      DASHBOARD_TEXT_PAIRS,
      "owner dashboard text pairs",
    );
    assert.equal(textRatios.length, DASHBOARD_TEXT_PAIRS.length * 2);

    const nonTextRatios = assertNonTextPairs(
      visualCss.palettes,
      DASHBOARD_NON_TEXT_PAIRS,
      "owner dashboard non-text pairs",
    );
    assert.equal(nonTextRatios.length, DASHBOARD_NON_TEXT_PAIRS.length * 2);
  });

  it("verifies /dashboard list, invalid-query, denial, and not-found states for keyboard focus, single h1, and label associations", async () => {
    const [cancelled] = await db
      .insert(schema.bookings)
      .values({
        serviceId: baseService.id,
        startsAt: new Date("2027-08-12T04:00:00.000Z"),
        endsAt: new Date("2027-08-12T05:00:00.000Z"),
        status: "cancelled",
        customerName: "Aarav Kulkarni",
        customerEmail: "aarav@example.com",
        customerPhone: "+919876500001",
      })
      .returning();

    await db.insert(schema.payments).values({
      bookingId: cancelled.id,
      provider: "razorpay",
      providerOrderId: "order_a11y_list",
      providerPaymentId: "pay_a11y_list",
      amount: 120000,
      currency: "INR",
      status: "captured",
      refundRequired: true,
    });

    const listMarkup = await renderedMarkup({
      path: DASHBOARD_PATH,
      render: () =>
        React.createElement(OwnerBookingsRoute, {
          searchParams: Promise.resolve({}),
          readOptions: { now: FIXED_NOW },
        }),
    });
    assertSingleHeadingAndLabels(listMarkup, 3, "/dashboard list");
    assertKeyboardControls(listMarkup, visualCss.text, {
      subject: "/dashboard list",
      expectedCount: 20,
    });

    const invalidQueryMarkup = await renderedMarkup({
      path: `${DASHBOARD_PATH}?status=unknown`,
      render: () =>
        React.createElement(OwnerBookingsRoute, {
          searchParams: Promise.resolve({ status: "unknown" }),
          readOptions: { now: FIXED_NOW },
        }),
    });
    assertSingleHeadingAndLabels(
      invalidQueryMarkup,
      3,
      "/dashboard invalid query",
    );
    assertKeyboardControls(invalidQueryMarkup, visualCss.text, {
      subject: "/dashboard invalid query",
      expectedCount: 14,
    });

    signInAs("stranger");
    const deniedMarkup = await renderedMarkup({
      path: DASHBOARD_PATH,
      render: () =>
        React.createElement(OwnerBookingsRoute, {
          searchParams: Promise.resolve({}),
          readOptions: { now: FIXED_NOW },
        }),
    });
    assertSingleHeadingAndLabels(deniedMarkup, 0, "/dashboard stranger denied");
    assertKeyboardControls(deniedMarkup, visualCss.text, {
      subject: "/dashboard stranger denied",
      expectedCount: 1,
    });

    const notFoundMarkup = await renderedMarkup({
      path: DASHBOARD_PATH,
      render: () => React.createElement(DashboardNotFound),
    });
    assertSingleHeadingAndLabels(notFoundMarkup, 0, "/dashboard not-found");
    assertKeyboardControls(notFoundMarkup, visualCss.text, {
      subject: "/dashboard not-found",
      expectedCount: 1,
    });
  });

  it("verifies /dashboard/bookings/[id] across confirmed, refund-required, settled, not-found, and error states", async () => {
    const [confirmed] = await db
      .insert(schema.bookings)
      .values({
        serviceId: baseService.id,
        startsAt: new Date("2027-08-13T04:00:00.000Z"),
        endsAt: new Date("2027-08-13T05:00:00.000Z"),
        status: "confirmed",
        customerName: "Meera Joshi",
        customerEmail: "meera@example.com",
        customerPhone: "+919876500002",
      })
      .returning();

    const [payment] = await db
      .insert(schema.payments)
      .values({
        bookingId: confirmed.id,
        provider: "razorpay",
        providerOrderId: "order_a11y_detail",
        providerPaymentId: "pay_a11y_detail",
        amount: 120000,
        currency: "INR",
        status: "captured",
        refundRequired: false,
      })
      .returning();

    const confirmedMarkup = await renderedMarkup({
      path: dashboardBookingDetailHref(confirmed.id),
      render: () =>
        React.createElement(OwnerBookingDetailRoute, {
          params: Promise.resolve({ id: confirmed.id }),
          onCancel: bookingActions.cancelBooking,
          onRetryRefund: bookingActions.retryBookingRefund,
        }),
    });
    assertSingleHeadingAndLabels(
      confirmedMarkup,
      0,
      "/dashboard/bookings/[id] confirmed",
    );
    assertKeyboardControls(confirmedMarkup, visualCss.text, {
      subject: "/dashboard/bookings/[id] confirmed",
      expectedCount: 16,
    });

    await db.update(schema.bookings).set({ status: "cancelled" });
    await db
      .update(schema.payments)
      .set({ refundRequired: true, refundAttempt: 1 });

    const refundRequiredMarkup = await renderedMarkup({
      path: dashboardBookingDetailHref(confirmed.id),
      render: () =>
        React.createElement(OwnerBookingDetailRoute, {
          params: Promise.resolve({ id: confirmed.id }),
          onCancel: bookingActions.cancelBooking,
          onRetryRefund: bookingActions.retryBookingRefund,
        }),
    });
    assertSingleHeadingAndLabels(
      refundRequiredMarkup,
      0,
      "/dashboard/bookings/[id] refund_required",
    );
    assertKeyboardControls(refundRequiredMarkup, visualCss.text, {
      subject: "/dashboard/bookings/[id] refund_required",
      expectedCount: 16,
    });

    await db.update(schema.payments).set({
      status: "refunded",
      refundRequired: false,
      providerRefundId: `rfnd_${payment.id.slice(0, 8)}`,
    });

    const settledMarkup = await renderedMarkup({
      path: dashboardBookingDetailHref(confirmed.id),
      render: () =>
        React.createElement(OwnerBookingDetailRoute, {
          params: Promise.resolve({ id: confirmed.id }),
          onCancel: bookingActions.cancelBooking,
          onRetryRefund: bookingActions.retryBookingRefund,
        }),
    });
    assertSingleHeadingAndLabels(
      settledMarkup,
      0,
      "/dashboard/bookings/[id] settled",
    );
    assertKeyboardControls(settledMarkup, visualCss.text, {
      subject: "/dashboard/bookings/[id] settled",
      expectedCount: 16,
    });

    for (const [label, Component] of [
      ["booking detail not-found", BookingDetailNotFound],
      ["availability not-found", AvailabilityNotFound],
      ["services not-found", ServicesNotFound],
      ["settings not-found", SettingsNotFound],
    ]) {
      const nfMarkup = await renderedMarkup({
        path: DASHBOARD_PATH,
        render: () => React.createElement(Component),
      });
      assertSingleHeadingAndLabels(nfMarkup, 0, label);
      assertKeyboardControls(nfMarkup, visualCss.text, {
        subject: label,
        expectedCount: 1,
      });
    }

    for (const [label, ErrorComponent] of [
      ["booking detail error", BookingDetailError],
      ["availability error", AvailabilityError],
      ["services error", ServicesError],
      ["settings error", SettingsError],
    ]) {
      const errMarkup = await renderedMarkup({
        path: DASHBOARD_PATH,
        render: () =>
          React.createElement(ErrorComponent, {
            error: Object.assign(new Error("Synthetic"), { digest: "dig_1" }),
            reset: () => {},
          }),
      });
      assertSingleHeadingAndLabels(errMarkup, 0, label);
      assertKeyboardControls(errMarkup, visualCss.text, {
        subject: label,
        expectedCount: 2,
      });
    }
  });

  it("verifies /dashboard/availability weekly hours and date exceptions controls, labels, and single h1", async () => {
    await availabilityActions.updateWeeklyHours([
      { weekday: 1, hours: { opens: "09:00", closes: "17:00" } },
      { weekday: 3, hours: { opens: "10:00", closes: "18:00" } },
    ]);
    await availabilityActions.addExceptionBlock({
      date: "2028-09-10",
      startsAt: "09:00",
      endsAt: "13:00",
    });
    await availabilityActions.addExceptionBlock({
      date: "2028-09-11",
    });

    const availabilityMarkup = await renderedMarkup({
      path: DASHBOARD_AVAILABILITY_PATH,
      render: () =>
        React.createElement(OwnerAvailabilityRoute, {
          onUpdateWeeklyHours: availabilityActions.updateWeeklyHours,
          onAddExceptionBlock: availabilityActions.addExceptionBlock,
          onRemoveExceptionBlock: availabilityActions.removeExceptionBlock,
        }),
    });

    // 7 weekdays * 3 fields (open checkbox, opens, closes) + 4 add-exception fields = 25 labels/fields.
    assertSingleHeadingAndLabels(
      availabilityMarkup,
      25,
      "/dashboard/availability",
    );
    // 5 nav links + 22 weekly-hours controls + 5 add-exception controls + 2 remove buttons + 3 header controls = 37 controls.
    assertKeyboardControls(availabilityMarkup, visualCss.text, {
      subject: "/dashboard/availability",
      expectedCount: 37,
    });
  });

  it("verifies /dashboard/services create/edit/toggle forms and unformattable/off-grid warning banners", async () => {
    const [legacy] = await db
      .insert(schema.services)
      .values({
        name: "Unformattable Legacy",
        description: "Legacy code",
        durationMinutes: 45,
        bufferMinutes: 0,
        price: 3500,
        currency: "ZZZ",
        active: false,
      })
      .returning();

    try {
      const servicesMarkup = await renderedMarkup({
        path: DASHBOARD_SERVICES_PATH,
        render: () =>
          React.createElement(OwnerServicesRoute, {
            catalogueOptions: { onUnformattablePrices: () => {} },
            onCreateService: serviceActions.createService,
            onUpdateService: serviceActions.updateService,
            onToggleServiceActive: serviceActions.toggleServiceActive,
          }),
      });

      assert.ok(
        servicesMarkup.includes('data-unformattable-price-banner="true"'),
      );
      assert.ok(
        servicesMarkup.includes('data-off-grid-duration-banner="true"'),
      );

      // 7 create-service fields + 2 service cards * 6 edit fields = 19 labels/fields.
      assertSingleHeadingAndLabels(servicesMarkup, 19, "/dashboard/services");
      // 5 nav links + 8 create-form controls + 2 cards * 8 controls + 3 header controls = 32 controls.
      assertKeyboardControls(servicesMarkup, visualCss.text, {
        subject: "/dashboard/services",
        expectedCount: 32,
      });
    } finally {
      const { eq } = require("drizzle-orm");
      await db.delete(schema.services).where(eq(schema.services.id, legacy.id));
    }
  });

  it("verifies /dashboard/settings business configuration, integration readiness, and maintenance sweep controls", async () => {
    const settingsMarkup = await renderedMarkup({
      path: DASHBOARD_SETTINGS_PATH,
      render: () =>
        React.createElement(OwnerSettingsRoute, {
          onUpdateSettings: settingsActions.updateBusinessSettings,
          onRunMaintenanceSweeps: settingsActions.runOwnerMaintenanceSweeps,
        }),
    });

    // 21 labelled business configuration fields across Required and Optional sections.
    assertSingleHeadingAndLabels(settingsMarkup, 21, "/dashboard/settings");
    assertKeyboardControls(settingsMarkup, visualCss.text, {
      subject: "/dashboard/settings",
      expectedCount: 42,
    });
  });
});
