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

  it("is both dates, ascending, when the widened window crosses local midnight", () => {
    // 22:00 to 23:00, widened by two hours either side: 20:00 on the fourteenth to 01:00 on the
    // fifteenth. A contender can start on either date, so both are locked, and the order is the
    // contract that keeps two multi-date holds from deadlocking.
    const keys = holdLockKeys({
      timezone: NEW_YORK,
      startsAt: instantIn(NEW_YORK, "2027-06-14", "22:00"),
      endsAt: instantIn(NEW_YORK, "2027-06-14", "23:00"),
      widestBufferMinutes: 120,
    });

    assert.deepEqual(datesOf(keys), ["2027-06-14", "2027-06-15"]);
  });

  it("is the date where the business is, not the date in UTC", () => {
    // One instant, two dates: 02:00Z is the evening of the fourteenth in New York and the morning of
    // the fifteenth in Kolkata. The keys follow the business, because the contention does.
    const startsAt = new Date("2027-06-15T02:00:00.000Z");
    const endsAt = new Date("2027-06-15T03:00:00.000Z");

    assert.deepEqual(
      datesOf(
        holdLockKeys({
          timezone: NEW_YORK,
          startsAt,
          endsAt,
          widestBufferMinutes: 0,
        }),
      ),
      ["2027-06-14"],
    );
    assert.deepEqual(
      datesOf(
        holdLockKeys({
          timezone: KOLKATA,
          startsAt,
          endsAt,
          widestBufferMinutes: 0,
        }),
      ),
      ["2027-06-15"],
    );
  });

  it("crosses a month end and a year end like any other date", () => {
    // addDays moves calendar strings, so the enumeration has to survive the boundaries it crosses.
    const spanning = (startDate, endDate) =>
      datesOf(
        holdLockKeys({
          timezone: NEW_YORK,
          startsAt: instantIn(NEW_YORK, startDate, "23:30"),
          endsAt: instantIn(NEW_YORK, endDate, "00:30"),
          widestBufferMinutes: 0,
        }),
      );

    assert.deepEqual(spanning("2027-01-31", "2027-02-01"), [
      "2027-01-31",
      "2027-02-01",
    ]);
    assert.deepEqual(spanning("2027-12-31", "2028-01-01"), [
      "2027-12-31",
      "2028-01-01",
    ]);
  });
});

describe("the cap on how many dates one hold may lock", () => {
  // A window of exactly seven days spans eight dates, which is the cap; one more date is past it.
  const from = new Date("2027-06-15T14:00:00.000Z");

  it("allows exactly the cap", () => {
    const keys = holdLockKeys({
      timezone: "UTC",
      startsAt: from,
      endsAt: new Date("2027-06-22T14:00:00.000Z"),
      widestBufferMinutes: 0,
    });

    const dates = datesOf(keys);

    assert.equal(dates.length, MAX_HOLD_LOCK_KEYS);
    assert.equal(dates[0], "2027-06-15");
    assert.equal(
      dates[MAX_HOLD_LOCK_KEYS - 1],
      "2027-06-22",
      "ascending, and the last date is the window's",
    );
  });

  it("refuses one date past it, rather than locking less", () => {
    const tooWide = holdLockKeys({
      timezone: "UTC",
      startsAt: from,
      endsAt: new Date("2027-06-23T02:00:00.000Z"),
      widestBufferMinutes: 0,
    });

    assert.equal(tooWide.ok, false);
    assert.equal(tooWide.issues.length, 1);
    assert.equal(tooWide.issues[0].code, "lock_window_too_wide");

    // A refusal, not a shorter key set: one global key would not conflict with any date key, so a
    // hold that took it would not be serialised against the ordinary holds inside its own window.
    // Refusing keeps the containment the sufficiency argument rests on.
    assert.equal(
      "data" in tooWide,
      false,
      "there is no key set to take, so nothing is inserted",
    );
  });

  it("reaches the refusal without enumerating an absurd window", () => {
    // The loop checks the cap as it goes, so a window of three thousand years costs nine dates of
    // work. Enumerating first would cost about a million, which is the difference this measures: a
    // refusal that arrives promptly, rather than a hang that eventually reports one.
    const started = process.hrtime.bigint();
    const absurd = holdLockKeys({
      timezone: "UTC",
      startsAt: new Date("2027-06-15T14:00:00.000Z"),
      endsAt: new Date("9999-12-31T00:00:00.000Z"),
      widestBufferMinutes: 0,
    });
    const milliseconds = Number(process.hrtime.bigint() - started) / 1e6;

    assert.equal(absurd.ok, false);
    assert.equal(absurd.issues[0].code, "lock_window_too_wide");
    assert.ok(milliseconds < 50, `${milliseconds}ms for three thousand years`);
  });
});

describe("two holds that contend", () => {
  // An existing row A: 22:00 to 23:00 on the fourteenth, its own service's buffer two hours.
  const A_START = instantIn(NEW_YORK, "2027-06-14", "22:00");
  const A_END = instantIn(NEW_YORK, "2027-06-14", "23:00");
  const A_BUFFER = 120;

  // A candidate B starting on the next local date, so the pair is exactly the one a service-plus-date
  // key would have let through.
  const B_START = instantIn(NEW_YORK, "2027-06-15", "00:30");
  const B_END = instantIn(NEW_YORK, "2027-06-15", "01:30");

  const keysFor = (startsAt, endsAt, widestBufferMinutes) =>
    datesOf(
      holdLockKeys({
        timezone: NEW_YORK,
        startsAt,
        endsAt,
        widestBufferMinutes,
      }),
    );

  it("is refused by the rule the grid ships, on the two inequalities", () => {
    // B.start < A.end + a and A.start - a < B.end, with a the buffer of A's own service. This is the
    // refusal the lock exists to serialise; the case asserts it before asserting anything about keys,
    // because a pair that does not contend needs no shared key.
    const shifted = (instant, minutes) =>
      new Date(instant.getTime() + minutes * 60_000);

    assert.ok(
      B_START < shifted(A_END, A_BUFFER),
      "B starts inside A's cleanup gap",
    );
    assert.ok(shifted(A_START, -A_BUFFER) < B_END, "and A reaches into B");
    // The two rows start on different local dates, which is exactly why a service-plus-date key
    // would have let this pair through: it would have handed them different keys and neither would
    // have waited for the other.
    assert.notEqual(
      time.utcToLocal(NEW_YORK, A_START).date,
      time.utcToLocal(NEW_YORK, B_START).date,
    );
  });

  it("shares a key, so the pair is serialised", () => {
    const a = new Set(keysFor(A_START, A_END, A_BUFFER));
    const b = keysFor(B_START, B_END, A_BUFFER);

    assert.ok(
      b.some((date) => a.has(date)),
      `${[...a].join(", ")} and ${b.join(", ")} do not intersect`,
    );
  });

  it("still shares one when the two read different widest buffers", () => {
    // The argument does not need the transactions to agree on M, so an owner editing a buffer
    // mid-flight opens no hole: A keyed itself when the catalogue's widest buffer was two hours, B
    // keys itself after every other buffer was cut to thirty minutes.
    const a = new Set(keysFor(A_START, A_END, 120));
    const b = keysFor(B_START, B_END, 30);

    assert.deepEqual([...a], ["2027-06-14", "2027-06-15"]);
    assert.deepEqual(b, ["2027-06-15"]);
    assert.ok(b.some((date) => a.has(date)));
  });

  it("covers every local date its own row touches, whichever M it read", () => {
    // The containment the sufficiency argument rests on, checked rather than assumed: whatever the
    // widest buffer, the key set includes the dates of the row itself. The row spans local midnight,
    // because a row inside one date would prove nothing — one key would cover it by accident.
    const startsAt = instantIn(NEW_YORK, "2027-06-14", "23:30");
    const endsAt = instantIn(NEW_YORK, "2027-06-15", "00:30");
    const rowDates = [
      time.utcToLocal(NEW_YORK, startsAt).date,
      time.utcToLocal(NEW_YORK, new Date(endsAt.getTime() - 1)).date,
    ];

    assert.deepEqual(rowDates, ["2027-06-14", "2027-06-15"]);

    for (const widestBufferMinutes of [0, 15, 30, 120, 1440]) {
      const dates = new Set(keysFor(startsAt, endsAt, widestBufferMinutes));

      for (const date of rowDates) {
        assert.ok(
          dates.has(date),
          `M=${widestBufferMinutes} left ${date} out of ${[...dates].join(", ")}`,
        );
      }
    }
  });
});

// -----------------------------------------------------------------------------------------------
// The write path, against the live database.
// -----------------------------------------------------------------------------------------------

const DATE = "2027-06-15";
const SUNDAY = "2027-06-20";
const INTERVAL = 30;

// Derived from the calendar rather than hardcoded, so the fixture follows the date.
const WEEKDAY = new Date(`${DATE}T12:00:00Z`).getUTCDay();

// Ahead of every date asked about, so nothing is in the past unless a case pins a later clock.
const NOW = new Date("2027-01-01T00:00:00.000Z");

const observed = {};

const at = (wallClock, date = DATE) => instantIn(NEW_YORK, date, wallClock);
const newToken = () => randomUUID();

async function setHours(weekday, opens, closes) {
  await db.delete(schema.weeklyHours);
  await db.insert(schema.weeklyHours).values({ weekday, opens, closes });
}

async function resetDay() {
  await db.delete(schema.bookings);
  await db.delete(schema.dateExceptions);
  await setHours(WEEKDAY, "09:00", "18:00");
}

const hold = (startsAt, over = {}) =>
  holdSlot(
    {
      serviceId: observed.hour.id,
      startsAt,
      holdToken: newToken(),
      ...over,
    },
    { now: NOW, onInconsistency: () => {} },
  );

before(async () => {
  await emptyEveryTable();
  await seedBusiness(NEW_YORK, INTERVAL);

  observed.hour = await addService({ name: "Haircut", durationMinutes: 60 });
  // Present from the start, so the widest buffer in the catalogue is 120 for every case below: the
  // lock keys widen by it and the range scan does too, which is what makes the two agree.
  observed.buffered = await addService({
    name: "Deep clean",
    durationMinutes: 60,
    bufferMinutes: 120,
  });
  observed.retired = await addService({
    name: "Retired",
    durationMinutes: 60,
    active: false,
  });
  observed.unpriced = await addService({
    name: "Unpriced",
    durationMinutes: 60,
    currency: "XXX",
  });

  await resetDay();
});

after(close);

describe("a hold that happens", () => {
  it("writes the row the grid justified, and nothing a customer could have supplied", async () => {
    await resetDay();

    const token = newToken();
    const result = await hold(at("09:00"), { holdToken: token });

    assert.equal(result.status, "held");
    assert.equal(typeof result.hold.id, "string");

    const [row] = await db.select().from(schema.bookings);

    assert.equal((await counts()).bookings, 1);
    assert.equal(row.status, "pending");
    assert.equal(row.serviceId, observed.hour.id);
    assert.equal(row.holdToken, token);

    // The instant asked for, and the end the grid gave it: the request carries no endsAt, so the row's
    // end can only have come from the offered slot.
    assert.deepEqual(row.startsAt, at("09:00"));
    assert.deepEqual(row.endsAt, at("10:00"));

    // Ten minutes from the one clock read the whole decision answered to.
    assert.deepEqual(row.holdExpiresAt, shiftByMinutes(NOW, HOLD_MINUTES));

    // A hold has no customer yet, and the check on a confirmed row is what makes that safe.
    assert.equal(row.customerName, null);
    assert.equal(row.customerEmail, null);
    assert.equal(row.customerPhone, null);
  });

  it("honours the business's configured holdMinutes setting when creating a hold", async () => {
    await resetDay();

    await db
      .update(schema.businessSettings)
      .set({ holdMinutes: 25 })
      .where(sql`true`);

    const result = await hold(at("09:00"));

    assert.equal(result.status, "held");
    assert.deepEqual(result.hold.holdExpiresAt, shiftByMinutes(NOW, 25));

    await db
      .update(schema.businessSettings)
      .set({ holdMinutes: 10 })
      .where(sql`true`);
  });

  it("reports a grid inconsistency through the caller's collector rather than the console", async () => {
    await resetDay();

    // A booking that starts on the neighbouring local day and reaches into the day asked about: the
    // known schema limitation, and the only finding the grid reports. It has to end inside the range
    // the day is scanned over, so it ends in the morning rather than just after midnight.
    await addBooking({
      serviceId: observed.hour.id,
      startsAt: at("20:00", "2027-06-14"),
      endsAt: at("07:30"),
      status: "confirmed",
    });

    const findings = [];
    const result = await holdSlot(
      {
        serviceId: observed.hour.id,
        startsAt: at("13:00"),
        holdToken: newToken(),
      },
      { now: NOW, onInconsistency: (finding) => findings.push(finding) },
    );

    assert.equal(findings.length, 1);
    assert.equal(findings[0].kind, "booking_outside_local_day");
    assert.equal(findings[0].askedFor, DATE);
    assert.equal(result.status, "held");
  });
});

describe("a hold that does not happen", () => {
  it("refuses an unknown service as a refusal, not as a validation failure", async () => {
    await resetDay();

    const result = await holdSlot(
      { serviceId: newToken(), startsAt: at("09:00"), holdToken: newToken() },
      { now: NOW, onInconsistency: () => {} },
    );

    assert.equal(result.status, "refused");
    assert.equal(result.reason, "unknown_service");
    assert.equal((await counts()).bookings, 0);

    // The grid answers the same question with a validation failure, so the refusal is a decision this
    // function made and not one it inherited.
    const read = await readSlots(
      { serviceId: newToken(), date: DATE },
      { now: NOW, onInconsistency: () => {} },
    );

    assert.equal(read.ok, false);
  });

  it("refuses an inactive service rather than reporting a day that was never offered", async () => {
    await resetDay();

    const result = await holdSlot(
      {
        serviceId: observed.retired.id,
        startsAt: at("09:00"),
        holdToken: newToken(),
      },
      { now: NOW, onInconsistency: () => {} },
    );

    assert.equal(result.status, "refused");
    assert.equal(result.reason, "service_inactive");
    assert.equal((await counts()).bookings, 0);

    // Which is why the reason is read off the service row: the grid hides a retired service quietly,
    // answering an open day with no slots, so inferring would have said slot_not_offered.
    const read = await readSlots(
      { serviceId: observed.retired.id, date: DATE },
      { now: NOW, onInconsistency: () => {} },
    );

    assert.equal(read.ok, true);
    assert.deepEqual(read.data, { slots: [], empty: null });
  });

  it("refuses a price that cannot be shown", async () => {
    await resetDay();

    const result = await holdSlot(
      {
        serviceId: observed.unpriced.id,
        startsAt: at("09:00"),
        holdToken: newToken(),
      },
      { now: NOW, onInconsistency: () => {} },
    );

    assert.equal(result.status, "refused");
    assert.equal(result.reason, "price_unavailable");
    assert.equal((await counts()).bookings, 0);
  });

  it("refuses an instant the grid does not offer, on an open day and on a closed one", async () => {
    await resetDay();

    // Half an hour before the window opens: the day has slots, this instant is not one of them.
    const offDay = await hold(at("08:30"));

    assert.equal(offDay.status, "refused");
    assert.equal(offDay.reason, "slot_not_offered");

    // Off the grid entirely, so no service could ever have offered it.
    const offGrid = await hold(at("09:07"));

    assert.equal(offGrid.reason, "slot_not_offered");

    // A weekday nobody wrote hours for. Still not just_taken: nothing was ever on offer to be taken.
    const closed = await holdSlot(
      {
        serviceId: observed.hour.id,
        startsAt: at("09:00", SUNDAY),
        holdToken: newToken(),
      },
      { now: NOW, onInconsistency: () => {} },
    );

    assert.equal(closed.reason, "slot_not_offered");
    assert.equal((await counts()).bookings, 0);
  });

  it("reports the last slot going as just_taken, which is the only reason that means it", async () => {
    await resetDay();

    // Nine offered hours, nine confirmed bookings: the day is full and every start in it is taken.
    for (let hour = 9; hour <= 17; hour += 1) {
      const opens = `${String(hour).padStart(2, "0")}:00`;
      const closes = `${String(hour + 1).padStart(2, "0")}:00`;

      await addBooking({
        serviceId: observed.hour.id,
        startsAt: at(opens),
        endsAt: at(closes),
        status: "confirmed",
      });
    }

    const read = await readSlots(
      { serviceId: observed.hour.id, date: DATE },
      { now: NOW, onInconsistency: () => {} },
    );

    assert.equal(read.ok, true);
    assert.deepEqual(read.data, { slots: [], empty: "fully_booked" });

    const result = await hold(at("14:00"));

    assert.equal(result.status, "refused");
    assert.equal(result.reason, "just_taken");
    assert.equal((await counts()).bookings, 9);
  });

  it("honours the buffer on the insert path, in both directions", async () => {
    await resetDay();

    const first = await holdSlot(
      {
        serviceId: observed.buffered.id,
        startsAt: at("09:00"),
        holdToken: newToken(),
      },
      { now: NOW, onInconsistency: () => {} },
    );

    assert.equal(first.status, "held");
    assert.deepEqual(first.hold.endsAt, at("10:00"));

    // Inside the 120 minutes of buffer that follow it: never offered, so never held. The constraint
    // is blind to buffers, which is exactly why the grid is asked again here rather than trusted.
    for (const wallClock of ["10:00", "11:00", "11:30"]) {
      const refused = await holdSlot(
        {
          serviceId: observed.buffered.id,
          startsAt: at(wallClock),
          holdToken: newToken(),
        },
        { now: NOW, onInconsistency: () => {} },
      );

      assert.equal(refused.reason, "slot_not_offered", `${wallClock} was held`);
    }

    // Exactly at the edge, where the half-open ranges stop touching: offered and held.
    const edge = await holdSlot(
      {
        serviceId: observed.buffered.id,
        startsAt: at("12:00"),
        holdToken: newToken(),
      },
      { now: NOW, onInconsistency: () => {} },
    );

    assert.equal(edge.status, "held");
    assert.equal((await counts()).bookings, 2);
  });

  it("sweeps a lapsed hold inside its own transaction, so the slot comes back", async () => {
    await resetDay();

    // Expiring exactly at the pinned clock: the sweep's filter is <=, so this one is gone by the time
    // the grid is read, and the token it held is free again.
    const lapsed = await addBooking({
      serviceId: observed.hour.id,
      startsAt: at("09:00"),
      endsAt: at("10:00"),
      status: "pending",
      holdExpiresAt: NOW,
    });

    const result = await hold(at("09:00"));

    assert.equal(result.status, "held");
    assert.equal((await counts()).bookings, 2);

    const [swept] = await db
      .select()
      .from(schema.bookings)
      .where(eq(schema.bookings.id, lapsed.id));

    assert.equal(swept.status, "expired");
    assert.equal(swept.holdExpiresAt, null);
  });

  it("leaves a hold that has not lapsed alone, and refuses the slot it holds", async () => {
    await resetDay();

    const live = await addBooking({
      serviceId: observed.hour.id,
      startsAt: at("09:00"),
      endsAt: at("10:00"),
      status: "pending",
      holdExpiresAt: new Date(NOW.getTime() + 1),
    });

    const result = await hold(at("09:00"));

    assert.equal(result.reason, "slot_not_offered");

    const [still] = await db
      .select()
      .from(schema.bookings)
      .where(eq(schema.bookings.id, live.id));

    assert.equal(still.status, "pending");
    assert.deepEqual(still.holdExpiresAt, new Date(NOW.getTime() + 1));
    assert.equal((await counts()).bookings, 1);
  });

  it("refuses a window too wide to lock, which is the one refusal that writes no row by design", async () => {
    await resetDay();

    // A catalogue whose widest buffer is a year: eight dates is the cap and this window is 731 of
    // them. Refusing is sound because a refused hold writes nothing; locking less would not be.
    const absurd = await addService({
      name: "Overnight",
      durationMinutes: 60,
      bufferMinutes: 525600,
    });

    const result = await hold(at("09:00"));

    assert.equal(result.status, "refused");
    assert.equal(result.reason, "lock_window_too_wide");
    assert.equal((await counts()).bookings, 0);

    await db.delete(schema.services).where(eq(schema.services.id, absurd.id));

    // And with it gone, the same request is held: the refusal was about the catalogue, not the slot.
    assert.equal((await hold(at("09:00"))).status, "held");
  });
});

describe("a token that has already been used", () => {
  it("answers a replay with the hold it already made, and writes no second row", async () => {
    await resetDay();

    const token = newToken();
    const first = await hold(at("09:00"), { holdToken: token });
    const replay = await hold(at("09:00"), { holdToken: token });

    assert.equal(first.status, "held");
    assert.equal(replay.status, "held");
    assert.equal(replay.hold.id, first.hold.id);
    assert.deepEqual(replay.hold.holdExpiresAt, first.hold.holdExpiresAt);
    assert.equal((await counts()).bookings, 1);
  });

  it("treats a lapsed hold's token as free, because the sweep runs before the token is read", async () => {
    await resetDay();

    const token = newToken();
    const first = await hold(at("09:00"), { holdToken: token });

    assert.equal(first.status, "held");

    // Lapse it by hand rather than by waiting: the sweep answers to the pinned clock, so a hold that
    // expired one minute before it is all this needs.
    await db
      .update(schema.bookings)
      .set({ holdExpiresAt: shiftByMinutes(NOW, -1) })
      .where(eq(schema.bookings.id, first.hold.id));

    const again = await hold(at("09:00"), { holdToken: token });

    assert.equal(again.status, "held");
    // A second hold, not the first returned: the row it replayed is expired and its token is free
    // again, which is only true because the sweep ran inside this transaction before the token read.
    assert.notEqual(again.hold.id, first.hold.id);
    assert.equal((await counts()).bookings, 2);

    const statuses = (await db.select().from(schema.bookings)).map(
      (row) => row.status,
    );

    assert.deepEqual(statuses.sort(), ["expired", "pending"]);
  });

  it("refuses the same token asking for a different slot, before the grid is consulted", async () => {
    await resetDay();

    const token = newToken();
    const first = await hold(at("09:00"), { holdToken: token });

    assert.equal(first.status, "held");

    // 14:00 is on offer and free, so only the token rule can refuse it — and the reason says which
    // rule fired rather than reporting the slot as taken.
    const second = await hold(at("14:00"), { holdToken: token });

    assert.equal(second.status, "refused");
    assert.equal(second.reason, "hold_already_exists");
    assert.equal((await counts()).bookings, 1);

    const [row] = await db.select().from(schema.bookings);

    assert.deepEqual(row.startsAt, at("09:00"));
  });
});

describe("how the write path runs", () => {
  it("does everything in one transaction, swept and locked before it is decided", async () => {
    await resetDay();

    const { result, statements } = await countedStatements(() =>
      hold(at("09:00")),
    );

    assert.equal(result.status, "held");

    // One connection for all of it, which is the only way to tell a transaction from the same
    // statements run on the pool beside it.
    assert.equal(new Set(statements.map((s) => s.client)).size, 1);

    const texts = textsOf(statements);
    const positionOf = (pattern) =>
      texts.findIndex((text) => pattern.test(text));
    const found = {
      begin: positionOf(/^begin/i),
      sweep: positionOf(/^update "bookings"/i),
      tokenRead: positionOf(/^select .* from "bookings"/i),
      settings: positionOf(/from "business_settings"/),
      service: positionOf(/from "services"/),
      widest: positionOf(/max\("buffer_minutes"\)/),
      firstLock: positionOf(/pg_advisory_xact_lock/),
      savepoint: positionOf(/^savepoint/i),
      insert: positionOf(/^insert into "bookings"/i),
      commit: positionOf(/^commit/i),
    };

    for (const [name, index] of Object.entries(found)) {
      assert.ok(index >= 0, `${name} never ran: ${texts.join(" | ")}`);
    }

    // The order the soundness rests on. The sweep is first so a lapsed hold is already expired when
    // its token is looked up; the token is read next so a customer's own hold never blocks them; the
    // locks are taken before the grid is read, so nothing can move between the read that justifies the
    // hold and the insert that makes it; and the savepoint wraps only the insert, so a refusal leaves
    // the transaction alive enough to read the row that won.
    assert.ok(
      found.begin < found.sweep &&
        found.sweep < found.tokenRead &&
        found.tokenRead < found.settings &&
        found.settings < found.service &&
        found.service < found.widest &&
        found.widest < found.firstLock &&
        found.firstLock < found.savepoint &&
        found.savepoint < found.insert &&
        found.insert < found.commit,
      `out of order: ${JSON.stringify(found)}`,
    );

    // Nothing writes before the locks are held, the sweep aside.
    const writesBeforeTheLocks = texts
      .slice(0, found.firstLock)
      .filter((text) => /^(insert|update|delete|savepoint)/i.test(text));

    assert.equal(writesBeforeTheLocks.length, 1);
    assert.match(writesBeforeTheLocks[0], /^update "bookings" set "status"/);

    // The cost, recorded rather than described: fourteen round trips for one hold. Four of them are
    // the grid's own reads, whose order belongs to src/services/slots.ts; their position after the
    // locks is this function's claim, and it is what the assertions above hold it to.
    assert.equal(texts.length, 14, `statements: ${texts.join(" | ")}`);

    // The service row is read twice, and the duplicate is a known cost: readSlots has no way to be
    // handed one, and widening its options to accept a row would be a larger change to a shipped
    // module than the one statement it saves. The third select from services is the widest buffer, so
    // the aggregate is what this pattern excludes.
    assert.equal(
      matching(statements, /^select (?!coalesce).*from "services"/),
      2,
    );
  });

  it("takes one lock per date the widened window touches, and reads the widest buffer as a number", async () => {
    await resetDay();

    assert.equal(typeof (await readWidestBufferMinutes(db)), "number");
    assert.equal(await readWidestBufferMinutes(db), 120);

    const { statements } = await countedStatements(() => hold(at("09:00")));
    const one = matching(statements, /pg_advisory_xact_lock/);

    // 09:00 to 10:00, widened by 120 on both ends, is one local date.
    assert.equal(one, 1);

    // A buffer of a day on either side reaches three, which is holdLockKeys on the real path rather
    // than a description of it.
    const wide = await addService({
      name: "Overnight",
      durationMinutes: 60,
      bufferMinutes: 1440,
    });

    const widened = await countedStatements(() => hold(at("14:00")));

    assert.equal(widened.result.status, "held");
    assert.equal(matching(widened.statements, /pg_advisory_xact_lock/), 3);

    await db.delete(schema.services).where(eq(schema.services.id, wide.id));
  });

  it("takes the keys in the order given, which is what stops two multi-date holds deadlocking", async () => {
    // A recording executor rather than a database: the claim is about order and count, and the SQL is
    // asserted on the real path by the case above. Each statement is rendered through the driver's own
    // dialect, which is also what shows the key travelling as a bound parameter and not as text.
    const sent = [];
    const executor = {
      execute: async (query) => {
        sent.push(db.dialect.sqlToQuery(query));

        return { rows: [] };
      },
    };

    const keys = [
      holdLockKey(NEW_YORK, "2027-06-16"),
      holdLockKey(NEW_YORK, "2027-06-14"),
      holdLockKey(NEW_YORK, "2027-06-15"),
    ].sort();

    await takeHoldLocks(keys, executor);

    assert.deepEqual(
      sent.map((statement) => statement.params),
      keys.map((key) => [key]),
    );

    for (const statement of sent) {
      assert.equal(
        statement.sql,
        "select pg_advisory_xact_lock(hashtextextended($1, 0))",
      );
    }
  });
});

// -----------------------------------------------------------------------------------------------
// Eight at once.
//
// The lock, the sweep and the grid read are all defended above by cases that run one call at a time,
// which is the only way to assert what a single hold does. What none of them can say is what happens
// when eight arrive together, and that is the case the design exists for: one row, everybody else
// answered with a reason rather than an error. Each case below measures how many of its calls were
// really in flight, because a race that was not a race would pass every assertion in it.
// -----------------------------------------------------------------------------------------------

const RACERS = 8;
const LOCK_STATEMENT = /pg_advisory_xact_lock/;

// What the eight came to. A hold is either held or refused with a reason, so anything else in the list
// is a failure of the case rather than an outcome to summarise — and a thrown error never arrives here
// at all, because Promise.all rejects and the runner reports the throw.
function summarise(results) {
  const held = results.filter((result) => result.status === "held");
  const refused = results.filter((result) => result.status === "refused");
  const other = results.filter(
    (result) => result.status !== "held" && result.status !== "refused",
  );

  return { held, refused, other };
}

const reasonsOf = (refused) => refused.map((result) => result.reason).sort();

// Widened by a buffer on both sides, which is how the grid decides what a booking blocks: two windows
// overlap when each starts before the other ends.
const overlaps = (startA, endA, startB, endB) => startA < endB && startB < endA;

const minutes = (count) => count * 60_000;

describe("the measurement the races are held to", () => {
  // A transaction, because that is what the helper can attribute a statement to: see in-flight.cjs for
  // why a query sent straight to the pool arrives out of the caller's async context. A hold is always a
  // transaction, so measuring these is measuring the thing the races drive.
  const ask = (marker) => () =>
    db.transaction((tx) => tx.execute(sql`select 1 as ${sql.raw(marker)}`));

  // An instrument that reads the same number whatever it is pointed at is worse than no instrument, so
  // here it is pointed at two transactions that meet and two that do not.
  it("counts two that overlap, and one that waits for the other", async () => {
    const together = await inFlight([ask("first"), ask("second")]);

    assert.equal(together.peakInFlight, 2);

    // The second task cannot reach the database until the first has left it, so the two spans are
    // disjoint and the peak has to fall to one.
    let open;
    const gate = new Promise((resolve) => {
      open = resolve;
    });

    const apart = await inFlight([
      async () => {
        const result = await ask("first")();

        open();

        return result;
      },
      async () => {
        await gate;

        return ask("second")();
      },
    ]);

    assert.equal(apart.peakInFlight, 1);
  });

  // The driver hook is global and eight transactions interleave their statements, so the tagging that
  // says which task issued which statement is the thing the whole measurement rests on.
  it("credits every statement to the task that issued it", async () => {
    const raced = await inFlight([ask("first"), ask("second")]);

    const textsFor = (index) =>
      raced.statements
        .filter((statement) => statement.index === index)
        .map((statement) => statement.text);

    assert.equal(
      raced.unattributed,
      0,
      "a statement no task was credited with",
    );
    assert.ok(
      textsFor(0).some((text) => text.includes("first")),
      textsFor(0).join(" | "),
    );
    assert.ok(
      textsFor(0).every((text) => !text.includes("second")),
      textsFor(0).join(" | "),
    );
    assert.ok(
      textsFor(1).some((text) => text.includes("second")),
      textsFor(1).join(" | "),
    );
    assert.ok(
      textsFor(1).every((text) => !text.includes("first")),
      textsFor(1).join(" | "),
    );
  });

  it("reports how long the statements it was asked about ran for", async () => {
    const raced = await inFlight(
      [
        () =>
          db.transaction((tx) =>
            tx.execute(sql`select ${sql.raw("pg_sleep(0.02)")} as slow`),
          ),
        ask("fast"),
      ],
      { matching: /pg_sleep/ },
    );

    assert.equal(raced.waits.length, 1, JSON.stringify(raced.waits));
    assert.ok(
      raced.waits[0].ms >= 15,
      `${raced.waits[0].ms}ms is not a twenty millisecond statement`,
    );
  });
});

describe("eight holds for one time, issued together", () => {
  it("records one row, and tells the other seven the time is not on offer", async (t) => {
    await resetDay();

    const raced = await inFlight(
      Array.from({ length: RACERS }, () => () => hold(at("10:00"))),
      { matching: LOCK_STATEMENT },
    );

    t.diagnostic(
      `peak in flight: ${raced.peakInFlight} of ${RACERS} | longest wait on the lock: ${Math.max(...raced.waits.map((wait) => wait.ms)).toFixed(2)}ms`,
    );

    // The claim this case exists for: they were in the database together, so what follows is an answer
    // to a race and not to eight turns.
    assert.ok(
      raced.peakInFlight >= 2,
      `only ${raced.peakInFlight} were in flight, so nothing raced`,
    );

    const { held, refused, other } = summarise(raced.results);

    assert.deepEqual(
      other,
      [],
      "a hold answered with something that is not a hold or a refusal",
    );
    assert.equal(
      held.length,
      1,
      `${held.length} of ${RACERS} were told the time was theirs`,
    );
    assert.equal(refused.length, RACERS - 1);
    assert.equal((await counts()).bookings, 1);

    // Not just_taken, and the reason is the lock: each of the seven waits for the winner to commit,
    // then reads a grid that no longer offers 10:00, so it is refused by the read rather than by the
    // constraint. just_taken is what a writer that skips the lock gets, which is the case below and
    // the one after it.
    assert.deepEqual(
      reasonsOf(refused),
      Array.from({ length: RACERS - 1 }, () => "slot_not_offered"),
    );

    const [row] = await db.select().from(schema.bookings);

    assert.equal(row.status, "pending");
    assert.deepEqual(row.startsAt, at("10:00"));
    assert.deepEqual(row.endsAt, at("11:00"));
    // The hold one of them was told about is the row that was written, and not a third thing.
    assert.equal(held[0].hold.id, row.id);
  });

  // The same race on a day with one time left, where the seven are told the day filled up rather than
  // that the time was never offered: the grid answers fully_booked, and just_taken is the reason that
  // means it. Both races write one row; the difference is only what a loser is told, and it follows
  // from the day rather than from the timing.
  it("tells the other seven the day filled up, when the time was the last of it", async (t) => {
    await resetDay();

    for (let hour = 9; hour <= 17; hour += 1) {
      if (hour === 14) continue;

      await addBooking({
        serviceId: observed.hour.id,
        startsAt: at(`${String(hour).padStart(2, "0")}:00`),
        endsAt: at(`${String(hour + 1).padStart(2, "0")}:00`),
        status: "confirmed",
      });
    }

    const raced = await inFlight(
      Array.from({ length: RACERS }, () => () => hold(at("14:00"))),
      { matching: LOCK_STATEMENT },
    );

    t.diagnostic(`peak in flight: ${raced.peakInFlight} of ${RACERS}`);

    assert.ok(
      raced.peakInFlight >= 2,
      `only ${raced.peakInFlight} were in flight`,
    );

    const { held, refused, other } = summarise(raced.results);

    assert.deepEqual(other, []);
    assert.equal(held.length, 1);
    assert.deepEqual(
      reasonsOf(refused),
      Array.from({ length: RACERS - 1 }, () => "just_taken"),
    );
    assert.equal((await counts()).bookings, 9, "eight confirmed and one hold");
  });

  // The constraint, asked directly and with nothing above the database involved: no service, no lock, no
  // grid and no savepoint, just two inserts that overlap. This is the proof that the line the write path
  // defends is not one the write path invented, and that a future path which forgets the lock still
  // cannot record two holds for one time.
  it("refuses an overlapping row at the database, whichever layer tried to write it", async (t) => {
    await resetDay();

    const insert = (startsAt, endsAt) =>
      db.execute(sql`
        insert into ${schema.bookings}
          (service_id, starts_at, ends_at, status, hold_expires_at, hold_token)
        values
          (${observed.hour.id}, ${startsAt}, ${endsAt}, 'pending',
           ${shiftByMinutes(NOW, HOLD_MINUTES)}, ${newToken()})
      `);

    await insert(at("10:00"), at("11:00"));

    const error = await insert(at("10:30"), at("11:30")).then(
      () => null,
      (thrown) => thrown,
    );

    assert.ok(
      error !== null,
      "the database accepted two overlapping holds, so nothing below the application is holding the line",
    );

    // Drizzle wraps what the driver threw, and the wrapper is not what PostgreSQL said.
    const cause = error.cause ?? error;

    t.diagnostic(
      `sqlstate ${cause.code} from ${cause.constraint}: ${cause.message}`,
    );

    assert.equal(cause.code, "23P01", cause.message);
    assert.equal(cause.constraint, "bookings_no_overlap");
    assert.equal(
      (await counts()).bookings,
      1,
      "the refused insert wrote nothing",
    );
  });
});

describe("eight holds that all violate one another's buffer", () => {
  // The exclusion constraint knows nothing about buffers, so this is the race the lock is really for:
  // eight starts the constraint would happily accept, because none of them overlaps another, and which
  // the grid refuses because each one sits inside another's cleanup gap. Without the lock several of
  // them would be recorded, and every one of those rows would be a booking the business cannot honour.
  it("records one row, and every refusal is a start the winner's buffer rules out", async (t) => {
    await resetDay();

    const DURATION = 60;
    const BUFFER = 120;
    // Eight starts a quarter of an hour apart, which is a span of one and three quarter hours: inside
    // the three hours either side of any one of them that the winner's buffer and duration reach, so
    // whichever wins, the other seven are refusals. The catalogue's interval is thirty minutes, so it
    // is set to fifteen for this case and put back afterwards — the same way the case above this one
    // borrows a hold duration.
    const starts = [
      "09:00",
      "09:15",
      "09:30",
      "09:45",
      "10:00",
      "10:15",
      "10:30",
      "10:45",
    ].map((wallClock) => at(wallClock));

    await db
      .update(schema.businessSettings)
      .set({ slotIntervalMinutes: 15 })
      .where(sql`true`);

    try {
      // All eight on offer before anybody holds one, and every pair of them in breach of the buffer:
      // the fixture is the race the case claims to drive, rather than eight starts of which seven were
      // never available to begin with.
      const offered = await readSlots(
        { serviceId: observed.buffered.id, date: DATE },
        { now: NOW, onInconsistency: () => {} },
      );

      assert.equal(offered.ok, true);

      for (const startsAt of starts) {
        assert.ok(
          offered.data.slots.some(
            (slot) => slot.startsAt.getTime() === startsAt.getTime(),
          ),
          `${startsAt.toISOString()} was never on offer`,
        );
      }

      for (const [index, one] of starts.entries()) {
        for (const other of starts.slice(index + 1)) {
          assert.ok(
            overlaps(
              one.getTime() - minutes(BUFFER),
              one.getTime() + minutes(DURATION + BUFFER),
              other.getTime() - minutes(BUFFER),
              other.getTime() + minutes(DURATION + BUFFER),
            ),
            `${one.toISOString()} and ${other.toISOString()} do not breach the buffer`,
          );
        }
      }

      const raced = await inFlight(
        starts.map(
          (startsAt) => () =>
            holdSlot(
              {
                serviceId: observed.buffered.id,
                startsAt,
                holdToken: newToken(),
              },
              { now: NOW, onInconsistency: () => {} },
            ),
        ),
        { matching: LOCK_STATEMENT },
      );

      t.diagnostic(
        `peak in flight: ${raced.peakInFlight} of ${RACERS} | longest wait on the lock: ${Math.max(...raced.waits.map((wait) => wait.ms)).toFixed(2)}ms`,
      );

      assert.ok(
        raced.peakInFlight >= 2,
        `only ${raced.peakInFlight} were in flight, so nothing raced`,
      );

      const { held, refused, other } = summarise(raced.results);

      assert.deepEqual(other, []);
      assert.equal(
        held.length,
        1,
        `${held.length} rows would have been written`,
      );
      assert.equal(refused.length, RACERS - 1);
      assert.deepEqual(
        reasonsOf(refused),
        Array.from({ length: RACERS - 1 }, () => "slot_not_offered"),
      );
      assert.equal((await counts()).bookings, 1);

      // And the buffer is intact between the row that was written and every start that was refused,
      // which is the point of the race: not that seven were turned away, but that each of the seven
      // would have been a booking this business could not have honoured back to back.
      const [row] = await db.select().from(schema.bookings);

      assert.equal(row.serviceId, observed.buffered.id);
      assert.ok(
        starts.some(
          (startsAt) => startsAt.getTime() === row.startsAt.getTime(),
        ),
        `${row.startsAt.toISOString()} is not one of the eight`,
      );

      for (const startsAt of starts) {
        if (startsAt.getTime() === row.startsAt.getTime()) continue;

        assert.ok(
          overlaps(
            row.startsAt.getTime() - minutes(BUFFER),
            row.endsAt.getTime() + minutes(BUFFER),
            startsAt.getTime(),
            startsAt.getTime() + minutes(DURATION),
          ),
          `${startsAt.toISOString()} was refused but does not breach the row's buffer`,
        );
      }
    } finally {
      await db
        .update(schema.businessSettings)
        .set({ slotIntervalMinutes: INTERVAL })
        .where(sql`true`);
    }
  });
});

describe("one submit posted twice at the same instant", () => {
  // A double click with JavaScript off is two posts, and they do not arrive in turn. What has to hold is
  // that one submit makes one hold: one row, and one identifier whichever way the two are answered.
  //
  // Which way they are answered is not guaranteed, and the reason is in the write path: the token is
  // read before the lock is taken, so that a double click is not told the time it is already holding
  // has gone. Two posts that arrive together can therefore both read no row for the token — the second
  // then waits for the first, reads a grid that no longer offers the time, and is refused — or the
  // second can read the first's row and answer with the same hold. Both are one hold, and the case
  // asserts that rather than pretending one of them always happens.
  it("makes one hold, and never two", async (t) => {
    await resetDay();

    const token = newToken();

    const raced = await inFlight(
      Array.from(
        { length: 2 },
        () => () => hold(at("09:00"), { holdToken: token }),
      ),
      { matching: LOCK_STATEMENT },
    );

    t.diagnostic(
      `peak in flight: ${raced.peakInFlight} of 2 | the two answers: ${raced.results
        .map((result) =>
          result.status === "held"
            ? `held ${result.hold.id}`
            : `${result.status} ${result.reason ?? ""}`.trim(),
        )
        .join(" | ")}`,
    );

    assert.ok(
      raced.peakInFlight >= 2,
      `only ${raced.peakInFlight} were in flight`,
    );

    const { held, other } = summarise(raced.results);

    assert.equal(
      held.length >= 1,
      true,
      "neither post was told it held the time",
    );
    assert.equal(
      new Set(held.map((result) => result.hold.id)).size,
      1,
      "one submit was answered with two different holds",
    );
    assert.deepEqual(
      other,
      [],
      "a double submit was answered with something that is not a hold or a refusal",
    );
    assert.equal((await counts()).bookings, 1);

    // The token still does its job afterwards, and deterministically: a third post arrives after the
    // row has committed, so it is answered with the same hold rather than with a refusal.
    const replay = await hold(at("09:00"), { holdToken: token });

    assert.equal(replay.status, "held");
    assert.equal(replay.hold.id, held[0].hold.id);
    assert.equal((await counts()).bookings, 1);
  });
});
