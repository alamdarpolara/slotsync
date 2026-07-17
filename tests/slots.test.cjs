"use strict";

// Slot calculation against a real PostgreSQL database: the grid, which window applies, what blocks a
// slot, daylight saving in both directions, and the two guards for the known schema limitation.

const assert = require("node:assert/strict");
const { after, before, describe, it } = require("node:test");
const { eq, sql } = require("drizzle-orm");

const {
  addBooking,
  addService,
  close,
  counts,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
  time,
} = require("./support/harness.cjs");
const {
  countedStatements,
  firstMatching,
  matching,
  textsOf,
} = require("./support/count-statements.cjs");

const {
  availableSlots,
  fitsSlotGrid,
  readSlots,
  SlotGridError,
} = require("@/services/slots");
const {
  BLOCKING_BOOKING_STATUSES,
  expireStaleHolds,
} = require("@/db/queries/bookings");

const TIMEZONE = "America/New_York";
const INTERVAL = 30;
const DATE = "2027-06-15";
const NEXT_DATE = "2027-06-16";
const SPRING_DATE = "2027-03-14";
const AUTUMN_DATE = "2027-11-07";

// Derived from the calendar rather than hardcoded, so the fixture follows the date.
const weekdayOf = (date) => new Date(`${date}T12:00:00Z`).getUTCDay();
const WEEKDAY = weekdayOf(DATE);
const NEXT_WEEKDAY = weekdayOf(NEXT_DATE);

// Ahead of every date asked about, so nothing is in the past unless a case pins a later clock.
const NOW = new Date("2027-01-01T00:00:00.000Z");

const observed = {};

const instantOf = (date, wallClock) =>
  time.localToUtc(TIMEZONE, date, wallClock).instant;
const localTimeOf = (instant) => time.utcToLocal(TIMEZONE, instant).time;
const localDateOf = (instant) => time.utcToLocal(TIMEZONE, instant).date;
const localTimes = (slots) => slots.map((slot) => localTimeOf(slot.startsAt));

async function clearDay() {
  await db.delete(schema.bookings);
  await db.delete(schema.dateExceptions);
  await db.delete(schema.weeklyHours);
}

async function setWeekly(weekday, opens, closes) {
  await db.delete(schema.weeklyHours);
  await db.insert(schema.weeklyHours).values({ weekday, opens, closes });
}

async function setExceptions(rows) {
  await db.delete(schema.dateExceptions);

  for (const row of rows) {
    await db.insert(schema.dateExceptions).values(row);
  }
}

async function setWindow(date, opens, closes) {
  await setExceptions([
    { date, startsAt: instantOf(date, opens), endsAt: instantOf(date, closes) },
  ]);
}

// A finding collector, so the guard is asserted rather than read off the console.
function collector() {
  const findings = [];

  return { findings, onInconsistency: (finding) => findings.push(finding) };
}

function slotsOn(date, options = {}) {
  return availableSlots(
    { serviceId: options.serviceId ?? observed.plain.id, date },
    { now: NOW, onInconsistency: () => {}, ...options },
  );
}

// The exclusion constraint is the authority on what may be booked, so every offered slot is trial
// inserted and rolled back: a slot the database would refuse must never be offered.
const ROLLBACK = new Error("roll back");

async function trialInsert(slot) {
  try {
    await db.transaction(async (tx) => {
      await tx.insert(schema.bookings).values({
        serviceId: observed.plain.id,
        startsAt: slot.startsAt,
        endsAt: slot.endsAt,
        customerName: "Consistency Check",
        customerEmail: "consistency@example.com",
        customerPhone: "0000000000",
        status: "confirmed",
        holdExpiresAt: null,
      });

      throw ROLLBACK;
    });
  } catch (error) {
    if (error !== ROLLBACK) {
      throw error;
    }
  }
}

before(async () => {
  await emptyEveryTable();
  await seedBusiness(TIMEZONE, INTERVAL);
  observed.plain = await addService({ name: "Haircut", durationMinutes: 60 });
  observed.buffered = await addService({
    name: "Colour",
    durationMinutes: 60,
    bufferMinutes: 30,
  });
  observed.inactive = await addService({
    name: "Retired",
    durationMinutes: 60,
    active: false,
  });
});

after(async () => {
  await emptyEveryTable();
  await close();
});

describe("input", () => {
  it("refuses a service identifier that is not a UUID", async () => {
    const result = await availableSlots({
      serviceId: "not-a-uuid",
      date: DATE,
    });

    assert.equal(result.ok, false);
    assert.equal(result.issues[0].path, "serviceId");
  });

  it("refuses a date that is not a calendar date", async () => {
    const result = await availableSlots({
      serviceId: observed.plain.id,
      date: "tomorrow",
    });

    assert.equal(result.ok, false);
    assert.equal(result.issues[0].path, "date");
  });

  it("reports a service that does not exist as a field issue", async () => {
    const result = await availableSlots({
      serviceId: "00000000-0000-4000-8000-000000000000",
      date: DATE,
    });

    assert.equal(result.ok, false);
    assert.equal(result.issues[0].code, "not_found");
    assert.equal(result.issues[0].path, "serviceId");
  });
});

describe("a day with nothing to offer", () => {
  before(clearDay);

  it("offers nothing when the weekday has no weekly hours", async () => {
    const result = await slotsOn(DATE);

    assert.equal(result.ok, true);
    assert.deepEqual(result.data, []);
  });

  it("offers nothing on a date closed by an exception", async () => {
    await setWeekly(WEEKDAY, "09:00", "17:00");
    await setExceptions([{ date: DATE, startsAt: null, endsAt: null }]);

    assert.deepEqual((await slotsOn(DATE)).data, []);
  });

  it("offers nothing for an inactive service, and does not treat it as an error", async () => {
    await setWeekly(WEEKDAY, "09:00", "17:00");
    await setExceptions([]);

    const result = await slotsOn(DATE, { serviceId: observed.inactive.id });

    assert.equal(result.ok, true);
    assert.deepEqual(result.data, []);
  });
});

describe("the weekly hours apply when the date has no exception", () => {
  before(async () => {
    await clearDay();
    await setWeekly(WEEKDAY, "09:00", "17:00");
  });

  it("offers every grid point the duration fits inside", async () => {
    const result = await slotsOn(DATE);

    assert.equal(result.ok, true);
    assert.equal(result.data.length, 15);
    assert.equal(localTimes(result.data)[0], "09:00");
    assert.equal(localTimes(result.data).at(-1), "16:00");
  });

  it("returns UTC instants, converted once at the boundary", async () => {
    const [first] = (await slotsOn(DATE)).data;

    assert.equal(first.startsAt.toISOString(), "2027-06-15T13:00:00.000Z");
    assert.equal(first.endsAt.toISOString(), "2027-06-15T14:00:00.000Z");
  });

  it("ends the last slot exactly when the window closes", async () => {
    const result = await slotsOn(DATE);

    assert.equal(localTimeOf(result.data.at(-1).endsAt), "17:00");
  });

  it("sorts the slots by the instant they start", async () => {
    const starts = (await slotsOn(DATE)).data.map((slot) =>
      slot.startsAt.getTime(),
    );

    assert.deepEqual(
      starts,
      [...starts].sort((a, b) => a - b),
    );
  });

  it("offers each instant once even when two weekly rows overlap", async () => {
    await db.delete(schema.weeklyHours);
    await db.insert(schema.weeklyHours).values([
      { weekday: WEEKDAY, opens: "09:00", closes: "12:00" },
      { weekday: WEEKDAY, opens: "11:00", closes: "14:00" },
    ]);

    const result = await slotsOn(DATE);
    const starts = result.data.map((slot) => slot.startsAt.getTime());

    assert.equal(new Set(starts).size, starts.length);
    assert.equal(localTimes(result.data)[0], "09:00");
    assert.equal(localTimes(result.data).at(-1), "13:00");
  });
});

