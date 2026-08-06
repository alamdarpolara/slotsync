"use strict";

// The hold page's read: what it decides, what it costs, and what it refuses to say.
//
// The first half needs no database, because decideHoldState is pure — one row shape and one instant
// in, one state out. What is checked is the order of the answers, the boundary the sweep shares, and
// that two rows a visitor cannot tell apart are not told apart.
//
// The second half is readHoldPage against the live database: an address that is not an identifier
// costing nothing at all, an identifier nobody ever held costing one statement, the page a running hold
// renders, a hold that ended rendering the same page whether or not the sweep has been past, a business
// with no clock to describe it in, a price with no exponent to divide by, and the fact that none of it
// writes — a visitor reloading a hold cannot change what they are looking at.

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { after, before, beforeEach, describe, it } = require("node:test");
const { eq } = require("drizzle-orm");

// The alias hook, installed here rather than left to the harness below, because the require after it
// needs the hook and has to come first.
require("./support/load-typescript.cjs").install();

// Assigns the same obviously-fake Razorpay credentials the contract suite uses, and it has to be this
// early: `env` resolves the whole schema on first access and memoises it, and the harness below calls
// `describeConnectionProblem()` at require time, which reads it. A variable assigned after that is one
// the resolved object never had, and the checkout cases would then be about this machine's `.env`
// rather than about the row they wrote. Required for its `KEY_ID` alone — nothing here constructs a
// provider — so a case asserts the value the row is read against instead of a second spelling of it.
const { KEY_ID } = require("./support/razorpay-provider.cjs");

const {
  addBooking,
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
  time,
} = require("./support/harness.cjs");
const {
  countedStatements,
  matching,
  textsOf,
} = require("./support/count-statements.cjs");
const { countedClockReads } = require("./support/count-clock-reads.cjs");
const {
  ROOT,
  readSource,
  repoRelative,
  sourcesUnder,
} = require("./support/sources.cjs");

const { addDays } = require("@/lib/dates");
const { formatStoredPrice } = require("@/lib/format");
const { shiftByMinutes } = require("@/lib/ranges");
const { expireStaleHolds } = require("@/db/queries/bookings");
const { decideHoldState, readHoldPage } = require("@/services/hold");
const { readHoldId } = require("@/validation");

const TIMEZONE = "America/New_York";
const INTERVAL = 30;
const DATE = "2027-06-15";
// 19:00 on the last day of 2026 where the business is, and the first of January in UTC: one instant,
// two dates, which is the same pin the booking page's suite uses.
const NOW = new Date("2027-01-01T00:00:00.000Z");
const TODAY = time.todayIn(TIMEZONE, NOW);
const NEVER_EXISTED = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";

const instantOf = (date, wallClock) =>
  time.localToUtc(TIMEZONE, date, wallClock).instant;

const observed = {};

// The read as the page calls it: one pinned instant, and no console noise from the default reporter.
function pageFor(id, options = {}) {
  return readHoldPage(readHoldId(id), {
    now: NOW,
    onUnformattablePrice: () => {},
    ...options,
  });
}
