"use strict";

// The page's one read, against a real database: what it offers, what it decides, how many times it
// touches the clock and the settings row, and what it does with a stored row it cannot make a grid
// from. Nothing here renders anything; the markup is a later prompt.

const assert = require("node:assert/strict");
const { after, before, describe, it } = require("node:test");
const { eq, inArray } = require("drizzle-orm");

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
  matching,
} = require("./support/count-statements.cjs");
const { countedClockReads } = require("./support/count-clock-reads.cjs");

const { readBookingPage } = require("@/services/booking");
const { readBookQuery } = require("@/validation/book");
const { BOOK_NOTICES } = require("@/lib/links");

const TIMEZONE = "America/New_York";
const INTERVAL = 30;
const DATE = "2027-06-15";
const NEVER_EXISTED = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";

// Derived from the calendar rather than hardcoded, so the fixture follows the date.
const weekdayOf = (date) => new Date(`${date}T12:00:00Z`).getUTCDay();
const WEEKDAY = weekdayOf(DATE);

// 19:00 on the last day of 2026 where the business is, and the first of January in UTC: one instant,
// two dates, which is what makes it worth pinning.
const NOW = new Date("2027-01-01T00:00:00.000Z");
const DEFAULT_DATE = time.todayIn(TIMEZONE, NOW);
const DEFAULT_WEEKDAY = weekdayOf(DEFAULT_DATE);

const observed = {};

async function clearDay() {
  await db.delete(schema.bookings);
  await db.delete(schema.dateExceptions);
  await db.delete(schema.weeklyHours);
  await db.insert(schema.weeklyHours).values([
    { weekday: WEEKDAY, opens: "09:00", closes: "17:00" },
    { weekday: DEFAULT_WEEKDAY, opens: "09:00", closes: "17:00" },
  ]);
}

async function closeDate(date) {
  await db.delete(schema.dateExceptions);
  await db.insert(schema.dateExceptions).values({
    date,
    startsAt: null,
    endsAt: null,
  });
}

const instantOf = (date, wallClock) =>
  time.localToUtc(TIMEZONE, date, wallClock).instant;

// One hour for a service that lasts one, so a single booking takes the whole day.
async function singleSlotDay() {
  await db.delete(schema.bookings);
  await db.delete(schema.dateExceptions);
  await db.delete(schema.weeklyHours);
  await db.insert(schema.weeklyHours).values({
    weekday: WEEKDAY,
    opens: "09:00",
    closes: "10:00",
  });
}

function collector() {
  const findings = [];

  return { findings, onDegraded: (finding) => findings.push(finding) };
}

// The read as the page calls it: one pinned instant, and no console noise from the default reporter.
function pageFor(query, options = {}) {
  return readBookingPage(readBookQuery(query), {
    now: NOW,
    onDegraded: () => {},
    ...options,
  });
}

