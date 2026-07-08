"use strict";

// The service catalogue through its actions: create, update, toggle, and the owner read path that
// stays in the service layer for a server component to call.

const assert = require("node:assert/strict");
const { after, before, describe, it } = require("node:test");

const {
  addService,
  catalogueService,
  close,
  counts,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
  serviceActions,
} = require("./support/harness.cjs");

const TIMEZONE = "America/New_York";
const ABSENT_ID = "00000000-0000-4000-8000-000000000000";

const observed = {};

const haircut = {
  name: "  Haircut  ",
  durationMinutes: 60,
  bufferMinutes: 10,
  price: 65000,
  currency: "INR",
  active: true,
};

before(async () => {
  await emptyEveryTable();
  await seedBusiness(TIMEZONE);
});

after(async () => {
  await emptyEveryTable();
  await close();
});

describe("creating a service", () => {
  it("lets the owner create one", async () => {
    observed.created = await serviceActions.createService(haircut);

    assert.equal(
      observed.created.status,
      "ok",
      JSON.stringify(observed.created),
    );
  });

  it("trims the name on the way in", () => {
    assert.equal(observed.created.data.name, "Haircut");
  });

  it("stores the buffer between bookings", () => {
    assert.equal(observed.created.data.bufferMinutes, 10);
  });

  it("stores an omitted description as null rather than an empty string", async () => {
    const [row] = await db.select().from(schema.services);

    assert.equal(row.description, null);
  });

  it("refuses a float price rather than rounding it", async () => {
    const result = await serviceActions.createService({
      ...haircut,
      name: "Shave",
      durationMinutes: 30,
      bufferMinutes: 0,
      price: 199.5,
    });

    assert.equal(result.status, "invalid");
    assert.equal(result.issues[0].path, "price");
  });

  it("refuses a negative buffer", async () => {
    const result = await serviceActions.createService({
      ...haircut,
      name: "Shave",
      bufferMinutes: -5,
    });

    assert.equal(result.status, "invalid");
    assert.equal(result.issues[0].path, "bufferMinutes");
  });
});

describe("toggling a service", () => {
  it("deactivates it", async () => {
    observed.off = await serviceActions.toggleServiceActive({
      id: observed.created.data.id,
      active: false,
    });

    assert.equal(observed.off.status, "ok");
    assert.equal(observed.off.data.active, false);
  });

  it("returns it to the state it started in when toggled twice", async () => {
    const on = await serviceActions.toggleServiceActive({
      id: observed.created.data.id,
      active: true,
    });

    assert.equal(on.status, "ok");
    assert.equal(on.data.active, observed.created.data.active);
  });

  it("sets the flag the caller asked for rather than flipping what is stored", async () => {
    const again = await serviceActions.toggleServiceActive({
      id: observed.created.data.id,
      active: true,
    });

    assert.equal(again.data.active, true);
  });
});

describe("updating a service", () => {
  it("lets the owner update a price", async () => {
    observed.updated = await serviceActions.updateService({
      id: observed.created.data.id,
      price: 70000,
    });

    assert.equal(observed.updated.status, "ok");
    assert.equal(observed.updated.data.price, 70000);
  });

  it("leaves the other fields alone", () => {
    assert.equal(observed.updated.data.name, "Haircut");
    assert.equal(observed.updated.data.durationMinutes, 60);
    assert.equal(observed.updated.data.bufferMinutes, 10);
  });

  it("refuses a malformed identifier before it reaches the database", async () => {
    const result = await serviceActions.updateService({
      id: "not-a-uuid",
      price: 1,
    });

    assert.equal(result.status, "invalid");
    assert.equal(result.issues[0].path, "id");
  });

  it("reports a service that does not exist as a field issue", async () => {
    const result = await serviceActions.updateService({
      id: ABSENT_ID,
      price: 1,
    });

    assert.equal(result.status, "invalid");
    assert.equal(result.issues[0].code, "not_found");
  });

  it("wrote only the one service", async () => {
    assert.equal((await counts()).services, 1);
  });
});

describe("a duration that does not fit the booking grid", () => {
  it("refuses a duration that is not a whole number of slot intervals", async () => {
    const result = await serviceActions.createService({
      ...haircut,
      name: "Shave",
      durationMinutes: 45,
    });

    assert.equal(result.status, "invalid");
    assert.equal(result.issues[0].path, "durationMinutes");
    assert.match(result.issues[0].message, /whole number of 30-minute slots/);
  });

  it("refuses an update that would break the interval", async () => {
    const result = await serviceActions.updateService({
      id: observed.created.data.id,
      durationMinutes: 45,
    });

    assert.equal(result.status, "invalid");
    assert.equal(result.issues[0].path, "durationMinutes");
  });

  it("accepts an update that leaves the duration alone", async () => {
    const result = await serviceActions.updateService({
      id: observed.created.data.id,
      bufferMinutes: 15,
    });

    assert.equal(result.status, "ok");
    assert.equal(result.data.durationMinutes, 60);
  });

  it("still wrote only the one service", async () => {
    assert.equal((await counts()).services, 1);
  });
});

describe("the owner read path", () => {
  it("lists a deactivated service too, because the owner manages the whole catalogue", async () => {
    const off = await serviceActions.toggleServiceActive({
      id: observed.created.data.id,
      active: false,
    });

    assert.equal(off.data.active, false);

    const list = await catalogueService.listServicesForOwner();

    assert.equal(list.length, 1);
    assert.equal(list[0].id, observed.created.data.id);
  });

  it("reports the price the last update stored", async () => {
    const [service] = await catalogueService.listServicesForOwner();

    assert.equal(service.price, 70000);
  });

  it("takes no input, so there is nothing to validate and no second authorization path", () => {
    assert.equal(catalogueService.listServicesForOwner.length, 0);
  });
});

describe("a business that has not been set up", () => {
  before(async () => {
    await db.delete(schema.businessSettings);
  });

  it("refuses to create a service rather than guess an interval", async () => {
    const result = await serviceActions.createService({
      ...haircut,
      name: "Shave",
    });

    assert.equal(result.status, "invalid");
    assert.equal(result.issues[0].code, "settings_missing");
  });

  it("refuses to update a service for the same reason", async () => {
    const result = await serviceActions.updateService({
      id: observed.created.data.id,
      price: 1,
    });

    assert.equal(result.status, "invalid");
    assert.equal(result.issues[0].code, "settings_missing");
  });

  it("still toggles a service, because the flag does not depend on the grid", async () => {
    const result = await serviceActions.toggleServiceActive({
      id: observed.created.data.id,
      active: true,
    });

    assert.equal(result.status, "ok");
  });
});

describe("a currency code the price cannot be formatted from", () => {
  // The previous block deleted the settings row, and the interval it carries is what a create is
  // validated against, so it comes back before anything here is written.
  before(async () => {
    await seedBusiness(TIMEZONE);
  });

  after(async () => {
    await db.delete(schema.services);
  });

  it("refuses a code that is three letters and means nothing", async () => {
    const result = await serviceActions.createService({
      ...haircut,
      name: "Token",
      currency: "XYZ",
    });

    assert.equal(result.status, "invalid");
    assert.equal(result.issues[0].path, "currency");
    assert.match(result.issues[0].message, /recognised currency code/);
  });

  it("refuses the same code in an update whose every other field is sound", async () => {
    const result = await serviceActions.updateService({
      id: observed.created.data.id,
      currency: "XYZ",
      price: 70000,
    });

    assert.equal(result.status, "invalid");
    assert.equal(result.issues[0].path, "currency");
  });

  it("refuses a lower-case code for its shape rather than for the catalogue", async () => {
    const result = await serviceActions.createService({
      ...haircut,
      name: "Token",
      currency: "inr",
    });

    assert.equal(result.status, "invalid");
    assert.match(result.issues[0].message, /three-letter currency code/);
  });

  it("wrote nothing while refusing", async () => {
    assert.equal((await counts()).services, 1);
  });

  it("accepts a code with no minor unit, because the exponent is Intl's", async () => {
    const result = await serviceActions.createService({
      ...haircut,
      name: "Trim",
      price: 1234,
      currency: "JPY",
    });

    assert.equal(result.status, "ok", JSON.stringify(result));
    assert.equal(result.data.currency, "JPY");
    assert.equal(result.data.price, 1234);
  });

  it("accepts a code with three for the same reason", async () => {
    const result = await serviceActions.updateService({
      id: observed.created.data.id,
      currency: "KWD",
    });

    assert.equal(result.status, "ok", JSON.stringify(result));
    assert.equal(result.data.currency, "KWD");
  });

  it("flags stored unformattable currencies and off-grid durations on the owner read path once per read", async () => {
    await db.delete(schema.services);

    const healthy = await addService({
      name: "Alpha Trim",
      durationMinutes: 60,
      price: 65000,
      currency: "INR",
      active: true,
    });
    const badCurrencyOne = await addService({
      name: "Beta Token",
      durationMinutes: 30,
      price: 12500,
      currency: "XYZ",
      active: true,
    });
    const badCurrencyRetired = await addService({
      name: "Gamma Voucher",
      durationMinutes: 30,
      price: 500,
      currency: "XYZ",
      active: false,
    });
    const paddedAndOffGrid = await addService({
      name: "Delta Custom",
      durationMinutes: 45,
      price: 900,
      currency: "IN",
      active: true,
    });

    const findings = [];
    const catalogue = await catalogueService.readOwnerCatalogue({
      onUnformattablePrices: (finding) => findings.push(finding),
    });

    assert.deepEqual(catalogue.business, {
      configured: true,
      businessName: "Acceptance Studio",
      timezone: TIMEZONE,
      slotIntervalMinutes: 30,
    });
    assert.equal(catalogue.services.length, 4);

    // Reported once for the whole read, with distinct codes in catalogue order and undivided labels.
    assert.equal(findings.length, 1);
    assert.deepEqual(findings[0], {
      codes: ["XYZ", "IN "],
      serviceCount: 3,
      storedPrices: ["XYZ 12500", "IN 900", "XYZ 500"],
    });

    const byId = new Map(catalogue.services.map((row) => [row.id, row]));

    assert.equal(byId.get(healthy.id).priceFormattable, true);
    assert.equal(byId.get(healthy.id).formattedPrice, "₹650.00");
    assert.equal(byId.get(healthy.id).storedPriceLabel, "INR 65000");
    assert.equal(byId.get(healthy.id).fitsGrid, true);

    assert.equal(byId.get(badCurrencyOne.id).priceFormattable, false);
    assert.equal(byId.get(badCurrencyOne.id).formattedPrice, null);
    assert.equal(byId.get(badCurrencyOne.id).storedPriceLabel, "XYZ 12500");
    assert.equal(byId.get(badCurrencyOne.id).fitsGrid, true);

    assert.equal(byId.get(badCurrencyRetired.id).active, false);
    assert.equal(byId.get(badCurrencyRetired.id).priceFormattable, false);

    assert.equal(byId.get(paddedAndOffGrid.id).priceFormattable, false);
    assert.equal(byId.get(paddedAndOffGrid.id).storedPriceLabel, "IN 900");
    assert.equal(byId.get(paddedAndOffGrid.id).fitsGrid, false);
  });

  it("clears the owner warnings once the stored row is repaired, and reports fitsGrid null when unconfigured", async () => {
    await db.delete(schema.services);

    const broken = await addService({
      name: "Legacy Cut",
      durationMinutes: 45,
      price: 50000,
      currency: "XYZ",
      active: true,
    });

    const repaired = await serviceActions.updateService({
      id: broken.id,
      durationMinutes: 60,
      currency: "INR",
    });

    assert.equal(repaired.status, "ok", JSON.stringify(repaired));

    const cleanFindings = [];
    const afterRepair = await catalogueService.listServicesForOwner({
      onUnformattablePrices: (finding) => cleanFindings.push(finding),
    });

    assert.equal(cleanFindings.length, 0);
    assert.equal(afterRepair.length, 1);
    assert.equal(afterRepair[0].priceFormattable, true);
    assert.equal(afterRepair[0].formattedPrice, "₹500.00");
    assert.equal(afterRepair[0].fitsGrid, true);

    await db.delete(schema.businessSettings);
    const unconfigured = await catalogueService.readOwnerCatalogue();

    assert.equal(unconfigured.business.configured, false);
    assert.equal(unconfigured.business.slotIntervalMinutes, null);
    assert.equal(unconfigured.services[0].fitsGrid, null);
  });
});
