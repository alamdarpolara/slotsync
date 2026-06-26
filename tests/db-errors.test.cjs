"use strict";

// Write errors, translated. Every case here drives a real insert and lets the database refuse it,
// because a fabricated error object would only prove that the classifier recognises the shape the test
// gave it. What is checked is the split this module holds: a refusal by a rule the database owns comes
// back as a DbConflictError naming the constraint and the SQLSTATE, and anything else comes back
// unchanged, so a genuine fault stays loud instead of being dressed as a field error.

const assert = require("node:assert/strict");
const { after, before, describe, it } = require("node:test");

const { eq } = require("drizzle-orm");

const {
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");

const { DbConflictError, classifyWriteError } = require("@/db/errors");

const TIMEZONE = "America/New_York";
const INTERVAL = 30;

const STARTS = new Date("2027-06-15T14:00:00.000Z");
const ENDS = new Date("2027-06-15T15:00:00.000Z");
const TOKEN = "11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const observed = {};

// Runs a write and hands back whatever it raised, or undefined when it landed.
async function raising(run) {
  try {
    await run();

    return undefined;
  } catch (error) {
    return error;
  }
}

const booking = (overrides) =>
  db.insert(schema.bookings).values({
    serviceId: observed.service.id,
    startsAt: STARTS,
    endsAt: ENDS,
    customerName: "Acceptance Customer",
    customerEmail: "customer@example.com",
    customerPhone: "0000000000",
    status: "confirmed",
    ...overrides,
  });

before(async () => {
  await emptyEveryTable();
  await seedBusiness(TIMEZONE, INTERVAL);
  observed.service = await addService({ name: "Haircut", durationMinutes: 60 });
});

after(async () => {
  await emptyEveryTable();
  await close();
});

describe("the two bookings constraints", () => {
  it("classifies the exclusion constraint a real overlapping insert raises", async () => {
    await db.delete(schema.bookings);
    await booking();

    // Half an hour into a confirmed hour: the exclusion constraint is what refuses it, and it is the
    // arbiter of the race rather than any check the application ran first.
    const error = await raising(() =>
      booking({
        startsAt: new Date("2027-06-15T14:30:00.000Z"),
        endsAt: new Date("2027-06-15T15:30:00.000Z"),
      }),
    );

    assert.ok(error, "the database refused the second insert");

