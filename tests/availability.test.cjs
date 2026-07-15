"use strict";

// The availability rules against a real PostgreSQL database: overlapping blocks, closed dates, the
// constraints underneath both, and weekly hours across a daylight saving transition.

const assert = require("node:assert/strict");
const { after, before, describe, it } = require("node:test");
const { sql } = require("drizzle-orm");

const {
  availabilityActions,
  availabilityQueries,
  close,
  counts,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
  time,
} = require("./support/harness.cjs");

const TIMEZONE = "America/New_York";
const SPLIT_DATE = "2027-06-15";
const CLOSED_DATE = "2027-06-20";

// Values one case captures for the next; cases inside a file run in declaration order.
const observed = {};

// The transition dates are looked up from Intl on every run, never assumed.
function offsetOn(dateText) {
  const instant = new Date(`${dateText}T12:00:00Z`);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const value = (type) => parts.find((part) => part.type === type).value;
  const local = Date.parse(
    `${value("year")}-${value("month")}-${value("day")}T${value("hour")}:${value("minute")}:00.000Z`,
  );

  return (local - instant.getTime()) / 60000;
}

function transitionIn(month) {
  let previous;

  for (let day = 1; day <= 31; day += 1) {
    const dateText = `${month}-${String(day).padStart(2, "0")}`;

    if (Number.isNaN(Date.parse(`${dateText}T12:00:00Z`))) {
      continue;
    }

    const offset = offsetOn(dateText);

    if (previous !== undefined && offset !== previous) {
      return { date: dateText, from: previous, to: offset };
    }

    previous = offset;
  }

  return undefined;
}

const shiftDays = (dateText, days) =>
  new Date(Date.parse(`${dateText}T12:00:00Z`) + days * 86400000)
    .toISOString()
    .slice(0, 10);

const weekdayOf = (dateText) => new Date(`${dateText}T12:00:00Z`).getUTCDay();

// Raw SQL, so a case can prove the database refuses a write that skipped every layer above it.
async function rawInsert(statement) {
  try {
    await db.execute(statement);

    return {};
  } catch (error) {
    // Drizzle wraps the driver error, so the SQLSTATE lives on the cause.
    const driver = error.cause ?? error;

    return { code: driver.code, constraint: driver.constraint };
  }
}

before(async () => {
  await emptyEveryTable();
  observed.empty = await counts();
  await seedBusiness(TIMEZONE);
});

after(async () => {
  await emptyEveryTable();
  await close();
});

describe("a clean database and a business that observes daylight saving", () => {
  it("starts from an empty database", () => {
    assert.deepEqual(observed.empty, {
      weekly: 0,
      exceptions: 0,
      services: 0,
      settings: 0,
      bookings: 0,
    });
  });

  it("stores the business timezone", async () => {
    const [settings] = await db.select().from(schema.businessSettings);

    assert.equal(settings.timezone, TIMEZONE);
  });
});

describe("two non-overlapping blocks on one date", () => {
  it("accepts the morning block", async () => {
    const result = await availabilityActions.addExceptionBlock({
      date: SPLIT_DATE,
      startsAt: "09:00",
      endsAt: "12:00",
    });

    assert.equal(result.status, "ok", JSON.stringify(result));
    observed.morning = result.data;
  });

  it("accepts the afternoon block", async () => {
    const result = await availabilityActions.addExceptionBlock({
      date: SPLIT_DATE,
      startsAt: "14:00",
      endsAt: "17:00",
    });

    assert.equal(result.status, "ok", JSON.stringify(result));
  });

  it("really stores both blocks on that one date", async () => {
    observed.splitRows =
      await availabilityQueries.listExceptionBlocksOn(SPLIT_DATE);

    assert.equal(observed.splitRows.length, 2);
  });

  it("stores each as the UTC instant the timezone boundary produced", () => {
    assert.deepEqual(
      observed.splitRows.map((row) => row.startsAt.toISOString()),
      ["2027-06-15T13:00:00.000Z", "2027-06-15T18:00:00.000Z"],
    );
  });

  it("takes the row count from nothing to two", async () => {
    assert.equal(observed.empty.exceptions, 0);
    assert.equal((await counts()).exceptions, 2);
  });
});

