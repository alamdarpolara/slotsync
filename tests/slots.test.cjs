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
