"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { mkdtempSync, readFileSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { after, before, beforeEach, describe, it } = require("node:test");

// Load render-markup first so request-scope installs Next's AsyncLocalStorage baseline first.
const {
  attributeOf,
  renderedMarkup,
  tagsOf,
} = require("./support/render-markup.cjs");
const { inActionScope } = require("./support/request-scope.cjs");

require("./support/load-typescript.cjs").install();

// Configure scripted Razorpay + Stripe credentials before `@/config/env` resolves.
const { createRazorpayScript } = require("./support/razorpay-provider.cjs");
const { createStripeScript } = require("./support/stripe-provider.cjs");

const {
  addBooking,
  addService,
  close,
  db,
  emptyEveryTable,
  resetRateLimits,
  schema,
  serviceActions,
  settingsActions,
  signInAs,
} = require("./support/harness.cjs");
const React = require("react");

const { OwnerSettingsRoute } = require("@/components/dashboard/settings-route");
const {
  runUpdateBusinessSettingsForm,
} = require("@/components/dashboard/settings-controls");
const { OwnerServicesRoute } = require("@/components/dashboard/services-route");
const {
  runCreateServiceForm,
} = require("@/components/dashboard/services-controls");
const { payNoticeCopyFor } = require("@/components/book/state-copy");
const {
  inferPaymentRegionFromCurrencies,
  resolveServiceCurrencyForRegion,
} = require("@/config/booking");
const {
  DASHBOARD_SERVICES_PATH,
  DASHBOARD_SETTINGS_PATH,
} = require("@/lib/links");
const { placeOrder } = require("@/services/payments/orders");
const { readOwnerSettings } = require("@/services/settings");

const FIXED_NOW = new Date("2027-09-14T08:00:00.000Z");
const HOLD_STARTS_AT = new Date("2027-09-15T10:00:00.000Z");
const HOLD_ENDS_AT = new Date("2027-09-15T11:00:00.000Z");

const CUSTOMER = {
  customerName: "Ananya Desai",
  customerEmail: "ananya@example.com",
  customerPhone: "+91 98765 43210",
};

function settingsFormData({
  businessName = "SlotSync Studio",
  timezone = "Asia/Kolkata",
  paymentRegion = "india",
  slotIntervalMinutes = "30",
  holdMinutes = "15",
  confirmBookedServiceCurrencyChange = false,
} = {}) {
  const form = new FormData();
  form.set("businessName", businessName);
  form.set("timezone", timezone);
  form.set("paymentRegion", paymentRegion);
  form.set("slotIntervalMinutes", String(slotIntervalMinutes));
  form.set("holdMinutes", String(holdMinutes));
  if (confirmBookedServiceCurrencyChange) {
    form.set("confirmBookedServiceCurrencyChange", "true");
  }
  return form;
}

describe("Payment region — /dashboard/settings UI, currency defaults, provider routing, migration defaults, and booked-service warning gate", () => {
  before(async () => {
    await emptyEveryTable();
  });

  beforeEach(async () => {
    await emptyEveryTable();
    await resetRateLimits();
    signInAs("owner");
  });

  after(async () => {
    await emptyEveryTable();
    await close();
  });

  it("renders Payment region ('India' / 'Worldwide') right beside Business timezone (IANA) on /dashboard/settings", async () => {
    await settingsActions.updateBusinessSettings({
      businessName: "Patan Dental Care",
      timezone: "Asia/Kolkata",
      paymentRegion: "india",
      slotIntervalMinutes: 30,
      holdMinutes: 15,
    });

    const markup = await renderedMarkup({
      path: DASHBOARD_SETTINGS_PATH,
      render: () =>
        React.createElement(OwnerSettingsRoute, {
          onUpdateSettings: settingsActions.updateBusinessSettings,
          onRunMaintenanceSweeps: settingsActions.runOwnerMaintenanceSweeps,
        }),
    });

    const selects = tagsOf(markup, "select");
    const selectIds = selects.map((tag) => attributeOf(tag, "id"));
    assert.deepEqual(selectIds.slice(0, 2), [
      "settings-timezone",
      "settings-payment-region",
    ]);

    const options = tagsOf(markup, "option").filter((tag) => {
      const val = attributeOf(tag, "value");
      return val === "india" || val === "worldwide";
    });
    assert.equal(options.length, 2);
    assert.ok(markup.includes(">India</option>"));
    assert.ok(markup.includes(">Worldwide</option>"));
    assert.ok(markup.includes("Payment region"));
  });

  it("prices India services in INR and routes checkout to Razorpay", async () => {
    const { result: saved } = await inActionScope(
      { path: DASHBOARD_SETTINGS_PATH },
      () =>
        runUpdateBusinessSettingsForm(
          settingsActions.updateBusinessSettings,
          null,
          settingsFormData({
            businessName: "Mumbai Skin Clinic",
            timezone: "Asia/Kolkata",
            paymentRegion: "india",
          }),
        ),
    );
    assert.equal(saved.status, "ok");
    assert.equal(saved.data.paymentRegion, "india");

    // Verify /dashboard/services prefills INR for India region.
    const servicesMarkup = await renderedMarkup({
      path: DASHBOARD_SERVICES_PATH,
      render: () =>
        React.createElement(OwnerServicesRoute, {
          onCreateService: serviceActions.createService,
          onUpdateService: serviceActions.updateService,
          onToggleServiceActive: serviceActions.toggleServiceActive,
        }),
    });
    assert.ok(
      servicesMarkup.includes('id="create-service-currency"') &&
        servicesMarkup.includes('value="INR"'),
    );

    // Omitting currency on createService defaults to INR when paymentRegion is india.
    const createForm = new FormData();
    createForm.set("name", "Ayurvedic Consultation");
    createForm.set("durationMinutes", "60");
    createForm.set("bufferMinutes", "0");
    createForm.set("price", "75000");
    createForm.set("active", "on");

    const { result: created } = await inActionScope(
      { path: DASHBOARD_SERVICES_PATH },
      () =>
        runCreateServiceForm(serviceActions.createService, null, createForm),
    );
    assert.equal(created.status, "ok");
    assert.equal(created.data.currency, "INR");

    // Hold a booking on this INR service and place an order — providerForCurrency routes to Razorpay.
    const hold = await addBooking({
      serviceId: created.data.id,
      startsAt: HOLD_STARTS_AT,
      endsAt: HOLD_ENDS_AT,
      status: "pending",
      holdExpiresAt: new Date(FIXED_NOW.getTime() + 15 * 60_000),
      customer: null,
    });

    const razorpayScript = createRazorpayScript();
    const orderOutcome = await placeOrder(
      {
        holdId: hold.id,
        ...CUSTOMER,
      },
      {
        now: FIXED_NOW,
        transport: razorpayScript.transport,
      },
    );

    assert.equal(orderOutcome.status, "ordered");
    assert.equal(orderOutcome.order.provider, "razorpay");
    assert.equal(orderOutcome.order.currency, "INR");
    assert.equal(orderOutcome.order.amount, 75000);
    assert.equal(razorpayScript.requests.length, 1);
  });

  it("prices Worldwide services in USD by default (preserving non-INR currencies) and routes checkout to Stripe", async () => {
    const { result: saved } = await inActionScope(
      { path: DASHBOARD_SETTINGS_PATH },
      () =>
        runUpdateBusinessSettingsForm(
          settingsActions.updateBusinessSettings,
          null,
          settingsFormData({
            businessName: "Global Coaching Studio",
            timezone: "America/New_York",
            paymentRegion: "worldwide",
          }),
        ),
    );
    assert.equal(saved.status, "ok");
    assert.equal(saved.data.paymentRegion, "worldwide");

    // Verify /dashboard/services prefills USD for Worldwide region.
    const servicesMarkup = await renderedMarkup({
      path: DASHBOARD_SERVICES_PATH,
      render: () =>
        React.createElement(OwnerServicesRoute, {
          onCreateService: serviceActions.createService,
          onUpdateService: serviceActions.updateService,
          onToggleServiceActive: serviceActions.toggleServiceActive,
        }),
    });
    assert.ok(
      servicesMarkup.includes('id="create-service-currency"') &&
        servicesMarkup.includes('value="USD"'),
    );

    // Omitting currency on createService defaults to USD when paymentRegion is worldwide.
    const createForm = new FormData();
    createForm.set("name", "Executive Coaching");
    createForm.set("durationMinutes", "60");
    createForm.set("bufferMinutes", "0");
    createForm.set("price", "15000");
    createForm.set("active", "on");

    const { result: created } = await inActionScope(
      { path: DASHBOARD_SERVICES_PATH },
      () =>
        runCreateServiceForm(serviceActions.createService, null, createForm),
    );
    assert.equal(created.status, "ok");
    assert.equal(created.data.currency, "USD");

    const hold = await addBooking({
      serviceId: created.data.id,
      startsAt: HOLD_STARTS_AT,
      endsAt: HOLD_ENDS_AT,
      status: "pending",
      holdExpiresAt: new Date(FIXED_NOW.getTime() + 15 * 60_000),
      customer: null,
    });

    const stripeScript = createStripeScript();
    const orderOutcome = await placeOrder(
      {
        holdId: hold.id,
        ...CUSTOMER,
      },
      {
        now: FIXED_NOW,
        transport: stripeScript.transport,
      },
    );

    assert.equal(orderOutcome.status, "ordered");
    assert.equal(orderOutcome.order.provider, "stripe");
    assert.equal(orderOutcome.order.currency, "USD");
    assert.equal(orderOutcome.order.amount, 15000);
    assert.ok(
      orderOutcome.order.redirectUrl.startsWith("https://checkout.stripe.com/"),
    );
    assert.equal(stripeScript.requests.length, 1);
  });

  it("backfills existing INR-only businesses to 'india' and all other businesses to 'worldwide' in migration 0019", async () => {
    // Pure helper truth table.
    assert.equal(inferPaymentRegionFromCurrencies(["INR", "inr "]), "india");
    assert.equal(inferPaymentRegionFromCurrencies([]), "worldwide");
    assert.equal(inferPaymentRegionFromCurrencies(["USD"]), "worldwide");
    assert.equal(inferPaymentRegionFromCurrencies(["INR", "USD"]), "worldwide");
    assert.equal(resolveServiceCurrencyForRegion("india", "USD"), "INR");
    assert.equal(resolveServiceCurrencyForRegion("worldwide", "INR"), "USD");
    assert.equal(resolveServiceCurrencyForRegion("worldwide", "EUR"), "EUR");

    // Extract the exact UPDATE backfill statement from drizzle/0019_payment_region.sql and execute it
    // against real PostgreSQL states inside a rolled-back transaction.
    const migrationSql = readFileSync(
      join(process.cwd(), "drizzle/0019_payment_region.sql"),
      "utf8",
    );
    const statements = migrationSql
      .split("--> statement-breakpoint")
      .map((chunk) => chunk.trim());
    const backfillSql = statements.find((stmt) =>
      stmt.startsWith('UPDATE "business_settings"'),
    );
    assert.ok(backfillSql, "0019_payment_region.sql contains backfill UPDATE");

    const client = await db.session.client.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        'ALTER TABLE "business_settings" ALTER COLUMN "payment_region" DROP NOT NULL',
      );

      const evaluateBackfillForCurrencies = async (currencies) => {
        await client.query('DELETE FROM "services"');
        await client.query('DELETE FROM "business_settings"');
        await client.query(
          `INSERT INTO "business_settings" ("business_name", "timezone", "slot_interval_minutes", "hold_minutes", "payment_region")
           VALUES ('Migration Probe', 'Asia/Kolkata', 30, 15, NULL)`,
        );
        for (let i = 0; i < currencies.length; i += 1) {
          await client.query(
            `INSERT INTO "services" ("name", "duration_minutes", "buffer_minutes", "price", "currency", "active")
             VALUES ($1, 30, 0, 5000, $2, true)`,
            [`Service ${i + 1}`, currencies[i]],
          );
        }
        await client.query(backfillSql);
        const res = await client.query(
          'SELECT "payment_region" FROM "business_settings" LIMIT 1',
        );
        return res.rows[0].payment_region;
      };

      assert.equal(await evaluateBackfillForCurrencies(["INR"]), "india");
      assert.equal(
        await evaluateBackfillForCurrencies(["INR", "INR"]),
        "india",
      );
      assert.equal(await evaluateBackfillForCurrencies([]), "worldwide");
      assert.equal(await evaluateBackfillForCurrencies(["USD"]), "worldwide");
      assert.equal(
        await evaluateBackfillForCurrencies(["INR", "EUR"]),
        "worldwide",
      );
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  it("syncs unbooked services immediately when Payment region changes, and warns before touching services with bookings or payments", async () => {
    await settingsActions.updateBusinessSettings({
      businessName: "Bespoke Atelier",
      timezone: "Asia/Kolkata",
      paymentRegion: "india",
      slotIntervalMinutes: 30,
      holdMinutes: 15,
    });

    const unbookedRupees = await addService({
      name: "Unbooked Styling",
      durationMinutes: 30,
      price: 40000,
      currency: "INR",
    });
    const euroService = await addService({
      name: "European Trunk Show",
      durationMinutes: 60,
      price: 12000,
      currency: "EUR",
    });

    // 1. With ZERO bookings/payments, switching India -> Worldwide updates INR -> USD immediately and keeps EUR!
    const immediateSwitch = await settingsActions.updateBusinessSettings({
      businessName: "Bespoke Atelier",
      timezone: "Asia/Kolkata",
      paymentRegion: "worldwide",
      slotIntervalMinutes: 30,
      holdMinutes: 15,
    });
    assert.equal(immediateSwitch.status, "ok");
    assert.equal(immediateSwitch.data.paymentRegion, "worldwide");
    assert.equal(immediateSwitch.data.updatedServicesCount, 1);

    let rows = await db.select().from(schema.services);
    let byId = new Map(rows.map((r) => [r.id, r.currency]));
    assert.equal(byId.get(unbookedRupees.id), "USD");
    assert.equal(byId.get(euroService.id), "EUR");

    // 2. Now create a booking + payment on `euroService` (EUR) and attempt switching Worldwide -> India
    // WITHOUT confirming booked-service currency changes.
    const bookedRow = await addBooking({
      serviceId: euroService.id,
      startsAt: HOLD_STARTS_AT,
      endsAt: HOLD_ENDS_AT,
      status: "confirmed",
    });
    const [paymentRow] = await db
      .insert(schema.payments)
      .values({
        bookingId: bookedRow.id,
        provider: "stripe",
        providerOrderId: "cs_test_existing_eur",
        providerPaymentId: "pi_existing_eur",
        amount: 12000,
        currency: "EUR",
        status: "captured",
      })
      .returning();

    const readBefore = await readOwnerSettings({ now: FIXED_NOW });
    assert.deepEqual(readBefore.bookedServiceImpact.india, {
      count: 1,
      serviceNames: ["European Trunk Show"],
    });
    assert.deepEqual(readBefore.bookedServiceImpact.worldwide, {
      count: 0,
      serviceNames: [],
    });

    const { result: warnedSwitch } = await inActionScope(
      { path: DASHBOARD_SETTINGS_PATH },
      () =>
        runUpdateBusinessSettingsForm(
          settingsActions.updateBusinessSettings,
          null,
          settingsFormData({
            businessName: "Bespoke Atelier",
            timezone: "Asia/Kolkata",
            paymentRegion: "india",
            confirmBookedServiceCurrencyChange: false,
          }),
        ),
    );
    assert.equal(warnedSwitch.status, "invalid");
    assert.equal(
      warnedSwitch.issues[0].code,
      "confirm_booked_service_currency_change",
    );
    assert.ok(warnedSwitch.issues[0].message.includes("European Trunk Show"));

    // Verify NOTHING was mutated when confirmation was withheld.
    const settingsAfterRefusal = await readOwnerSettings({ now: FIXED_NOW });
    assert.equal(settingsAfterRefusal.values.paymentRegion, "worldwide");
    rows = await db.select().from(schema.services);
    byId = new Map(rows.map((r) => [r.id, r.currency]));
    assert.equal(byId.get(unbookedRupees.id), "USD");
    assert.equal(byId.get(euroService.id), "EUR");

    // 3. Submit again WITH explicit confirmation — updates business_settings + services atomically,
    // while leaving historical payment records untouched.
    const { result: confirmedSwitch } = await inActionScope(
      { path: DASHBOARD_SETTINGS_PATH },
      () =>
        runUpdateBusinessSettingsForm(
          settingsActions.updateBusinessSettings,
          null,
          settingsFormData({
            businessName: "Bespoke Atelier",
            timezone: "Asia/Kolkata",
            paymentRegion: "india",
            confirmBookedServiceCurrencyChange: true,
          }),
        ),
    );
    assert.equal(confirmedSwitch.status, "ok");
    assert.equal(confirmedSwitch.data.paymentRegion, "india");
    assert.equal(confirmedSwitch.data.updatedServicesCount, 2);

    rows = await db.select().from(schema.services);
    byId = new Map(rows.map((r) => [r.id, r.currency]));
    assert.equal(byId.get(unbookedRupees.id), "INR");
    assert.equal(byId.get(euroService.id), "INR");

    const [storedPayment] = await db.select().from(schema.payments);
    assert.equal(storedPayment.id, paymentRow.id);
    assert.equal(storedPayment.currency, "EUR");

    // 4. Switching India -> Worldwide now warns about `euroService` (now INR, with a booking/payment)
    // until confirmed, and once confirmed converts INR -> USD.
    const unconfirmedBack = await settingsActions.updateBusinessSettings({
      businessName: "Bespoke Atelier",
      timezone: "Asia/Kolkata",
      paymentRegion: "worldwide",
      slotIntervalMinutes: 30,
      holdMinutes: 15,
    });
    assert.equal(unconfirmedBack.status, "invalid");
    assert.equal(
      unconfirmedBack.issues[0].code,
      "confirm_booked_service_currency_change",
    );

    const confirmedBack = await settingsActions.updateBusinessSettings({
      businessName: "Bespoke Atelier",
      timezone: "Asia/Kolkata",
      paymentRegion: "worldwide",
      slotIntervalMinutes: 30,
      holdMinutes: 15,
      confirmBookedServiceCurrencyChange: true,
    });
    assert.equal(confirmedBack.status, "ok");
    rows = await db.select().from(schema.services);
    byId = new Map(rows.map((r) => [r.id, r.currency]));
    assert.equal(byId.get(unbookedRupees.id), "USD");
    assert.equal(byId.get(euroService.id), "USD");
  });

  it("keeps the 'This business cannot take a payment yet' not_configured error working for both India and Worldwide", async () => {
    assert.equal(
      payNoticeCopyFor("not_configured").title,
      "This business cannot take a payment yet",
    );

    await settingsActions.updateBusinessSettings({
      businessName: "Unconfigured Provider Studio",
      timezone: "Asia/Kolkata",
      paymentRegion: "india",
      slotIntervalMinutes: 30,
      holdMinutes: 15,
    });

    const indiaService = await addService({
      name: "India Session",
      durationMinutes: 30,
      price: 50000,
      currency: "INR",
    });
    const worldwideService = await addService({
      name: "Worldwide Session",
      durationMinutes: 30,
      price: 5000,
      currency: "USD",
    });

    const indiaHold = await addBooking({
      serviceId: indiaService.id,
      startsAt: HOLD_STARTS_AT,
      endsAt: HOLD_ENDS_AT,
      status: "pending",
      holdExpiresAt: new Date(FIXED_NOW.getTime() + 15 * 60_000),
      customer: null,
    });
    const worldwideHold = await addBooking({
      serviceId: worldwideService.id,
      startsAt: new Date("2027-09-16T10:00:00.000Z"),
      endsAt: new Date("2027-09-16T11:00:00.000Z"),
      status: "pending",
      holdExpiresAt: new Date(FIXED_NOW.getTime() + 15 * 60_000),
      customer: null,
    });

    // Spawn an isolated child process with all payment provider env vars stripped so `env` resolves
    // with neither Razorpay nor Stripe configured.
    const emptyEnvFile = join(
      mkdtempSync(join(tmpdir(), "payment-region-not-configured-")),
      "empty.env",
    );
    writeFileSync(emptyEnvFile, "");

    const childEnv = { ...process.env };
    for (const key of [
      "RAZORPAY_KEY_ID",
      "RAZORPAY_KEY_SECRET",
      "RAZORPAY_WEBHOOK_SECRET",
      "STRIPE_SECRET_KEY",
      "STRIPE_WEBHOOK_SECRET",
      "APP_URL",
      "NODE_OPTIONS",
    ]) {
      delete childEnv[key];
    }

    const probeScript = `
      require("./tests/support/load-typescript.cjs").install();
      const { placeOrder } = require("@/services/payments/orders");
      const { payNoticeCopyFor } = require("@/components/book/state-copy");
      const { closeDb } = require("@/db");
      (async () => {
        const now = new Date(${JSON.stringify(FIXED_NOW.toISOString())});
        const customer = ${JSON.stringify(CUSTOMER)};
        const inr = await placeOrder({ holdId: ${JSON.stringify(indiaHold.id)}, ...customer }, { now });
        const usd = await placeOrder({ holdId: ${JSON.stringify(worldwideHold.id)}, ...customer }, { now });
        await closeDb();
        process.stdout.write(JSON.stringify({
          inrReason: inr.status === "refused" ? inr.reason : inr.status,
          usdReason: usd.status === "refused" ? usd.reason : usd.status,
          title: payNoticeCopyFor("not_configured").title,
        }));
      })().catch((err) => {
        console.error(err);
        process.exit(1);
      });
    `;

    const child = spawnSync(
      process.execPath,
      [`--env-file=${emptyEnvFile}`, "-e", probeScript],
      {
        cwd: process.cwd(),
        env: childEnv,
        encoding: "utf8",
      },
    );

    assert.equal(child.status, 0, child.stderr);
    const parsed = JSON.parse(child.stdout);
    assert.deepEqual(parsed, {
      inrReason: "not_configured",
      usdReason: "not_configured",
      title: "This business cannot take a payment yet",
    });
  });
});
