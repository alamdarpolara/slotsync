"use strict";

// The hold: which dates it has to lock, and what the write path does with them.
//
// The first half needs no database, because holdLockKeys is pure: what is checked is the key set
// itself — one date for a midday hold, both dates when the widened window crosses local midnight, the
// date where the business is rather than the UTC date, the cap and the refusal past it, and the pair of
// holds that contend sharing a key even when they read different widest buffers, which is the two
// inequalities from the plan as an executable claim.
//
// The second half is holdSlot against the live database: every refusal, the row a hold writes, the
// buffer honoured on the insert path in both directions, a replayed token, and the transaction all of
// it runs in.
//
// The last part is the same calls arriving together rather than in turn. A race driven as two awaits in
// a row proves nothing about a race, so these are issued with Promise.all and measured: how many of
// them were inside the database at the same instant is counted from the driver, and every case asserts
// that the count was more than one before it asserts anything about the outcome.

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { after, before, describe, it } = require("node:test");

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
  textsOf,
} = require("./support/count-statements.cjs");
const { inFlight } = require("./support/in-flight.cjs");
const { eq, sql } = require("drizzle-orm");

const { shiftByMinutes } = require("@/lib/ranges");

const { HOLD_MINUTES } = require("@/config/booking");
const { readSlots } = require("@/services/slots");
const {
  readWidestBufferMinutes,
  takeHoldLocks,
} = require("@/db/queries/bookings");
const {
  HOLD_LOCK_KEY_PREFIX,
  MAX_HOLD_LOCK_KEYS,
  holdLockKey,
  holdLockKeys,
  holdSlot,
} = require("@/services/hold");

const NEW_YORK = "America/New_York";
const KOLKATA = "Asia/Kolkata";

// A wall clock where the business is, as the instant it means.
const instantIn = (timezone, date, wallClock) =>
  time.localToUtc(timezone, date, wallClock).instant;

// The dates a key set locks, in the order the insert must take them.
const datesOf = (result) => {
  assert.equal(result.ok, true, JSON.stringify(result));

  return result.data.map((key) => {
    assert.ok(
      key.startsWith(HOLD_LOCK_KEY_PREFIX),
      `${key} is not namespaced, so a later feature's lock could collide with it`,
    );

    return key.slice(HOLD_LOCK_KEY_PREFIX.length);
  });
};

describe("the keys one hold takes", () => {
  it("is one local date for a midday hold", () => {
    const keys = holdLockKeys({
      timezone: NEW_YORK,
      startsAt: instantIn(NEW_YORK, "2027-06-15", "10:00"),
      endsAt: instantIn(NEW_YORK, "2027-06-15", "11:00"),
      widestBufferMinutes: 30,
    });

    assert.deepEqual(datesOf(keys), ["2027-06-15"]);
    assert.deepEqual(keys.data, [holdLockKey("2027-06-15")]);
  });

