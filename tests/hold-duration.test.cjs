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

describe("the hold duration, named once", () => {
  it("defaults to HOLD_MINUTES and propagates business_settings.holdMinutes through settings, holds, and /book", () => {
    assert.ok(read("src/db/schema/settings.ts").includes("hold_minutes"));
    assert.ok(
      read("drizzle/0001_naive_lady_vermin.sql").includes("hold_minutes"),
    );
    assert.ok(
      read("src/db/schema/settings.ts").includes(
        "business_settings_hold_minutes_positive",
      ),
    );

    assert.ok(mentioning("holdMinutes").includes("src/db/schema/settings.ts"));
    assert.ok(mentioning("holdMinutes").includes("src/services/hold.ts"));
    assert.ok(mentioning("holdMinutes").includes("src/services/settings.ts"));

    assert.deepEqual(mentioning("export const HOLD_MINUTES"), [
      "src/config/booking.ts",
    ]);

    const defined = /export const HOLD_MINUTES = (\d+)/.exec(
      read("src/config/booking.ts"),
    );

    assert.ok(defined, "src/config/booking.ts defines the constant");
    assert.equal(Number(defined[1]), HOLD_MINUTES);
    assert.equal(HOLD_MINUTES, 10, "default hold lasts ten minutes");
  });
});

describe("the moment a hold stops being one", () => {
  before(async () => {
    await emptyEveryTable();
    await seedBusiness(TIMEZONE, INTERVAL);
    observed.service = await addService({ name: "Held", durationMinutes: 60 });
  });

  // A slot later the same day, so the hold row is a plausible one and bookings_ends_after_starts is
  // satisfied without any case having to think about it.
  const heldSlot = (expiresAt) =>
    addBooking({
      serviceId: observed.service.id,
      startsAt: new Date("2027-06-15T18:00:00.000Z"),
      endsAt: new Date("2027-06-15T19:00:00.000Z"),
      status: "pending",
      holdExpiresAt: expiresAt,
    });

  it("expires at the boundary, and not one millisecond before it", async () => {
    await db.delete(schema.bookings);

    const now = new Date("2027-06-15T14:00:00.000Z");
    const expiry = shiftByMinutes(now, HOLD_MINUTES);
    const hold = await heldSlot(expiry);

    assert.equal(
      expiry.getTime() - now.getTime(),
      HOLD_MINUTES * MINUTE_MILLISECONDS,
      "the hold path composes the constant with the instant arithmetic that already ships",
    );
    assert.equal(expiry.toISOString(), "2027-06-15T14:10:00.000Z");

    // The sweep filter is <=, so the boundary instant itself is already stale.
    assert.equal(
      await expireStaleHolds(new Date(expiry.getTime() - 1)),
      0,
      "a millisecond early changes nothing",
    );
    const early = await rowOf(hold);

    assert.equal(
      early.status,
      "pending",
      "a millisecond early it is still a hold",
    );
    assert.equal(early.holdExpiresAt.getTime(), expiry.getTime());

    assert.equal(
      await expireStaleHolds(expiry),
      1,
      "at the boundary it sweeps",
    );

    const swept = await rowOf(hold);

    assert.equal(swept.status, "expired");
    assert.equal(
      swept.holdExpiresAt,
      null,
      "cleared in the same statement, as bookings_hold_invariant requires",
    );
  });

  it("counts elapsed time, so the night the clocks fall back does not stretch a hold", async () => {
    await db.delete(schema.bookings);

    // 01:55 where the business is, on the first Sunday of November 2027: the hour repeats at 02:00,
    // so ten minutes of elapsed time lands on a wall clock that reads earlier than the one the hold
    // was taken at. A hold that meant ten minutes on the clock would last seventy.
    const now = new Date("2027-11-07T05:55:00.000Z");
    const expiry = shiftByMinutes(now, HOLD_MINUTES);

    assert.deepEqual(time.utcToLocal(TIMEZONE, now), {
      date: "2027-11-07",
      time: "01:55",
    });
    assert.deepEqual(time.utcToLocal(TIMEZONE, expiry), {
      date: "2027-11-07",
      time: "01:05",
    });
    assert.equal(expiry.toISOString(), "2027-11-07T06:05:00.000Z");

    const hold = await addBooking({
      serviceId: observed.service.id,
      startsAt: new Date("2027-11-07T15:00:00.000Z"),
      endsAt: new Date("2027-11-07T16:00:00.000Z"),
      status: "pending",
      holdExpiresAt: expiry,
    });

    assert.equal(
      await expireStaleHolds(new Date("2027-11-07T06:04:59.999Z")),
      0,
      "still a hold while the repeated hour is running",
    );
    assert.equal((await rowOf(hold)).status, "pending");
    assert.equal(
      await expireStaleHolds(new Date("2027-11-07T06:05:00.000Z")),
      1,
    );

    const swept = await rowOf(hold);

    assert.equal(swept.status, "expired");
    assert.equal(swept.holdExpiresAt, null);
  });
});
