"use strict";

// The hold duration, and the moment it ends. Three claims, all about the one decision:
//
//   1. the duration is named once, in src/config/booking.ts, and the business_settings.hold_minutes
//      column that has existed since migration 0001 is still shipped and still read by nothing, so it
//      cannot be wired up by accident while the constant is the decision;
//   2. a hold written with a pinned now stops being a hold exactly HOLD_MINUTES later, measured
//      against the sweep that ships — at the last millisecond before the boundary and at it;
//   3. those are minutes of elapsed time, not of wall clock, which only differs on a night when the
//      clocks move, so that is the night this measures.
//
// The grid is not involved: what blocks a slot is already settled in tests/slots.test.cjs, and this
// file is about when a hold stops being one.

const assert = require("node:assert/strict");
const { readdirSync, readFileSync } = require("node:fs");
const { join, relative, sep } = require("node:path");
const { before, describe, it } = require("node:test");

const { eq } = require("drizzle-orm");

const {
  addBooking,
  addService,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
  time,
} = require("./support/harness.cjs");

const { HOLD_MINUTES } = require("@/config/booking");
const { expireStaleHolds } = require("@/db/queries/bookings");
const { shiftByMinutes } = require("@/lib/ranges");

const TIMEZONE = "America/New_York";
const INTERVAL = 30;
const ROOT = join(__dirname, "..");
const MINUTE_MILLISECONDS = 60_000;

const observed = {};

function filesUnder(directory) {
  const found = [];

  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      found.push(...filesUnder(path));
    } else if (/\.tsx?$/.test(entry.name)) {
      found.push(path);
    }
  }

  return found;
}

const repoPath = (absolute) => relative(ROOT, absolute).split(sep).join("/");
const read = (path) => readFileSync(join(ROOT, path), "utf8");

// Every file under src/ whose text contains the token, as repo-relative paths, sorted so a deepEqual
// names the offenders rather than counting them.
const mentioning = (token) =>
  filesUnder(join(ROOT, "src"))
    .filter((file) => readFileSync(file, "utf8").includes(token))
    .map(repoPath)
    .sort();

const rowOf = async (booking) => {
  const [row] = await db
    .select()
    .from(schema.bookings)
    .where(eq(schema.bookings.id, booking.id));

  return row;
};

