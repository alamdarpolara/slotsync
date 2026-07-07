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
