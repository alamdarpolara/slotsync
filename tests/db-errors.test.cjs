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

    const conflict = classifyWriteError(error);

    assert.ok(conflict instanceof DbConflictError);
    assert.equal(conflict.constraint, "bookings_no_overlap");
    assert.equal(conflict.sqlState, "23P01");
    assert.match(conflict.message, /bookings_no_overlap/);
  });

  it("classifies the token index a real second submit raises", async () => {
    await db.delete(schema.bookings);
    await booking({
      status: "pending",
      holdExpiresAt: new Date("2027-06-15T14:10:00.000Z"),
      holdToken: TOKEN,
    });

    // The same form submitted again, on a different slot: one live hold per token.
    const error = await raising(() =>
      booking({
        startsAt: new Date("2027-06-15T15:00:00.000Z"),
        endsAt: new Date("2027-06-15T16:00:00.000Z"),
        status: "pending",
        holdExpiresAt: new Date("2027-06-15T15:10:00.000Z"),
        holdToken: TOKEN,
      }),
    );

    assert.ok(error, "the database refused the second submit");

    const conflict = classifyWriteError(error);

    assert.ok(conflict instanceof DbConflictError);
    assert.equal(conflict.constraint, "bookings_hold_token_live_unique");
    assert.equal(
      conflict.sqlState,
      "23505",
      "the same SQLSTATE an unrelated uniqueness failure raises, which is why the name decides",
    );
  });

  it("leaves an unrelated 23505 alone", async () => {
    // The settings table's boolean primary key admits one row, so a second is a uniqueness failure
    // that means nothing to a customer and must not be dressed as a field error.
    const error = await raising(() =>
      db.insert(schema.businessSettings).values({
        businessName: "A Second Business",
        timezone: TIMEZONE,
        slotIntervalMinutes: INTERVAL,
        holdMinutes: 10,
      }),
    );

    assert.ok(error, "the database refused a second settings row");

    const driver = error.cause ?? error;

    assert.equal(
      driver.code,
      "23505",
      "the case really is a uniqueness failure",
    );

    const classified = classifyWriteError(error);

    assert.equal(classified instanceof DbConflictError, false);
    assert.equal(classified, error, "the very object it was given, unchanged");
  });
});

describe("what the classifier was already doing", () => {
  it("still classifies the two availability names", async () => {
    await db.delete(schema.dateExceptions);
    await db.insert(schema.dateExceptions).values({
      date: "2027-06-15",
      startsAt: new Date("2027-06-15T14:00:00.000Z"),
      endsAt: new Date("2027-06-15T15:00:00.000Z"),
    });

    const overlapping = classifyWriteError(
      await raising(() =>
        db.insert(schema.dateExceptions).values({
          date: "2027-06-15",
          startsAt: new Date("2027-06-15T14:30:00.000Z"),
          endsAt: new Date("2027-06-15T15:30:00.000Z"),
        }),
      ),
    );

    assert.ok(overlapping instanceof DbConflictError);
    assert.equal(overlapping.constraint, "date_exceptions_no_overlap");
    assert.equal(overlapping.sqlState, "23P01");

    await db.delete(schema.dateExceptions);
    await db.insert(schema.dateExceptions).values({
      date: "2027-06-16",
      startsAt: null,
      endsAt: null,
    });

    const secondClosed = classifyWriteError(
      await raising(() =>
        db.insert(schema.dateExceptions).values({
          date: "2027-06-16",
          startsAt: null,
          endsAt: null,
        }),
      ),
    );

    assert.ok(secondClosed instanceof DbConflictError);
    assert.equal(
      secondClosed.constraint,
      "date_exceptions_one_closed_per_date",
    );
    assert.equal(secondClosed.sqlState, "23505");
  });

  it("passes a fault through untouched, so it stays loud", async () => {
    for (const fault of [
      new Error("the pool is gone"),
      new TypeError("cannot read properties of undefined"),
      undefined,
      null,
    ]) {
      assert.equal(classifyWriteError(fault), fault);
    }
  });

  it("passes through a driver error with a SQLSTATE but no known constraint", async () => {
    // A check violation the list does not name — bookings_confirmed_has_customer — is a real refusal
    // by a real rule, and it is still not one a caller can render as a field error until somebody
    // decides what the customer should be told.
    await db.delete(schema.bookings);
    const [hold] = await db
      .insert(schema.bookings)
      .values({
        serviceId: observed.service.id,
        startsAt: STARTS,
        endsAt: ENDS,
        customerName: null,
        customerEmail: null,
        customerPhone: null,
        status: "pending",
        holdExpiresAt: new Date("2027-06-15T14:10:00.000Z"),
      })
      .returning();

    // Confirming a hold that carries no customer: a real refusal by a real rule, and still not one
    // the classifier may translate, because nobody has decided what a customer is told about it.
    const error = await raising(() =>
      db
        .update(schema.bookings)
        .set({ status: "confirmed", holdExpiresAt: null })
        .where(eq(schema.bookings.id, hold.id)),
    );

    assert.ok(error, "the update was refused");

    const driver = error.cause ?? error;

    assert.equal(driver.code, "23514");
    assert.equal(driver.constraint, "bookings_confirmed_has_customer");
    assert.equal(
      classifyWriteError(error),
      error,
      "left for a caller to interpret",
    );
    assert.equal(hold.status, "pending", "the row it was written as");
  });
});
