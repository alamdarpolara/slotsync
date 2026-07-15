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
