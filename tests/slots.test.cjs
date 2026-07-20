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

describe("the grid is clipped to the window, not stretched to fit it", () => {
  before(clearDay);

  it("starts at the first grid point after a window that opens between two", async () => {
    await setWeekly(WEEKDAY, "09:15", "17:00");

    const times = localTimes((await slotsOn(DATE)).data);

    assert.equal(times[0], "09:30");
    assert.ok(!times.includes("09:00"));
  });

  it("drops a slot that would end after the window closes", async () => {
    await setWeekly(WEEKDAY, "09:00", "16:45");

    const times = localTimes((await slotsOn(DATE)).data);

    assert.equal(times.at(-1), "15:30");
    assert.ok(!times.includes("16:00"));
  });

  it("offers nothing when the window is shorter than the service", async () => {
    await setWeekly(WEEKDAY, "09:00", "09:45");

    assert.deepEqual((await slotsOn(DATE)).data, []);
  });
});

describe("exception blocks replace the weekly hours for their date", () => {
  before(clearDay);

  it("offers slots inside a split morning and afternoon", async () => {
    await setExceptions([
      {
        date: DATE,
        startsAt: instantOf(DATE, "09:00"),
        endsAt: instantOf(DATE, "12:00"),
      },
      {
        date: DATE,
        startsAt: instantOf(DATE, "14:00"),
        endsAt: instantOf(DATE, "17:00"),
      },
    ]);

    const times = localTimes((await slotsOn(DATE)).data);

    assert.equal(times[0], "09:00");
    assert.equal(times.at(-1), "16:00");
    assert.ok(times.includes("11:00"), "the last morning slot");
    assert.ok(times.includes("14:00"), "the first afternoon slot");
    assert.ok(!times.includes("12:00"), "nothing inside the gap");
    assert.ok(!times.includes("13:30"), "nothing inside the gap");
  });

  it("generates the grid independently inside each block", async () => {
    await setExceptions([
      {
        date: DATE,
        startsAt: instantOf(DATE, "09:00"),
        endsAt: instantOf(DATE, "10:00"),
      },
      {
        date: DATE,
        startsAt: instantOf(DATE, "15:00"),
        endsAt: instantOf(DATE, "16:00"),
      },
    ]);

    assert.deepEqual(localTimes((await slotsOn(DATE)).data), [
      "09:00",
      "15:00",
    ]);
  });

  it("ignores the weekly hours entirely for that date", async () => {
    await setWeekly(WEEKDAY, "09:00", "17:00");
    await setWindow(DATE, "10:00", "11:00");

    assert.deepEqual(localTimes((await slotsOn(DATE)).data), ["10:00"]);
  });

  it("keeps the day closed even when the weekly hours say otherwise", async () => {
    await setWeekly(WEEKDAY, "09:00", "17:00");
    await setExceptions([{ date: DATE, startsAt: null, endsAt: null }]);

    assert.deepEqual((await slotsOn(DATE)).data, []);
  });
});

describe("what blocks a slot", () => {
  before(async () => {
    await clearDay();
    await setWeekly(WEEKDAY, "09:00", "17:00");
  });

  const book = (opens, closes, status, serviceId) =>
    addBooking({
      serviceId: serviceId ?? observed.plain.id,
      startsAt: instantOf(DATE, opens),
      endsAt: instantOf(DATE, closes),
      status,
      holdExpiresAt:
        status === "pending"
          ? instantOf(DATE, "08:00").toISOString()
          : undefined,
    });

  it("a confirmed booking removes the slots it occupies", async () => {
    await db.delete(schema.bookings);
    await book("10:00", "11:00", "confirmed");

    const times = localTimes((await slotsOn(DATE)).data);

    assert.ok(!times.includes("10:00"));
    assert.ok(!times.includes("10:30"), "a slot that overlaps it halfway");
    assert.ok(times.includes("09:00"), "earlier slots are untouched");
    assert.ok(times.includes("11:00"), "the next slot starts where it ends");
  });

  it("a pending booking removes the slot it occupies", async () => {
    await db.delete(schema.bookings);
    await book("10:00", "11:00", "pending");

    assert.ok(!localTimes((await slotsOn(DATE)).data).includes("10:00"));
  });

  it("a cancelled booking does not", async () => {
    await db.delete(schema.bookings);
    await book("10:00", "11:00", "cancelled");

    assert.ok(localTimes((await slotsOn(DATE)).data).includes("10:00"));
  });

  it("an expired booking does not", async () => {
    await db.delete(schema.bookings);
    await book("10:00", "11:00", "expired");

    assert.ok(localTimes((await slotsOn(DATE)).data).includes("10:00"));
  });

  // The constraint reads the status column and nothing else, so on its own this row would still
  // block. What frees the slot is the sweep the read runs first, in the transaction it owns.
  it("a pending hold whose expiry has passed is swept by the read, and stops blocking", async () => {
    await db.delete(schema.bookings);
    observed.lapsed = await book("10:00", "11:00", "pending");

    const now = instantOf(DATE, "09:00");

    assert.equal(observed.lapsed.status, "pending");
    assert.ok(new Date(observed.lapsed.holdExpiresAt) < now, "the hold lapsed");
    assert.ok(
      localTimes((await slotsOn(DATE, { now })).data).includes("10:00"),
      "no scheduler ran and nothing else expired it: the read did, before it built the grid",
    );
  });

  it("and the row it swept says so", async () => {
    const [row] = await db
      .select()
      .from(schema.bookings)
      .where(eq(schema.bookings.id, observed.lapsed.id));

    assert.equal(row.status, "expired");
    assert.equal(
      row.holdExpiresAt,
      null,
      "the invariant clears the expiry with the status",
    );
  });

  it("respects the booked service's cleanup gap after it", async () => {
    await db.delete(schema.bookings);
    await book("09:00", "10:00", "confirmed", observed.buffered.id);

    const times = localTimes((await slotsOn(DATE)).data);

    assert.ok(!times.includes("10:00"), "still inside the gap");
    assert.ok(times.includes("10:30"), "the gap has passed");
  });

  it("respects the booked service's cleanup gap before it", async () => {
    await db.delete(schema.bookings);
    await book("11:00", "12:00", "confirmed", observed.buffered.id);

    const times = localTimes((await slotsOn(DATE)).data);

    assert.ok(!times.includes("10:00"), "would end inside the gap");
    assert.ok(!times.includes("10:30"), "starts inside the gap");
    assert.ok(times.includes("09:30"), "ends exactly where the gap begins");
  });

  it("ignores the buffer of the service being booked", async () => {
    await db.delete(schema.bookings);
    await book("09:00", "10:00", "confirmed");

    const times = localTimes(
      (await slotsOn(DATE, { serviceId: observed.buffered.id })).data,
    );

    assert.ok(times.includes("10:00"), "the candidate's own gap is not a rule");
  });
});

describe("slots whose start has passed are not offered", () => {
  before(async () => {
    await clearDay();
    await setWeekly(WEEKDAY, "09:00", "17:00");
  });

  it("drops every slot that has already started", async () => {
    const times = localTimes(
      (await slotsOn(DATE, { now: instantOf(DATE, "10:15") })).data,
    );

    assert.equal(times[0], "10:30");
    assert.ok(!times.includes("10:00"));
    assert.ok(!times.includes("09:00"));
  });

  it("still offers a slot that starts exactly now", async () => {
    const times = localTimes(
      (await slotsOn(DATE, { now: instantOf(DATE, "10:00") })).data,
    );

    assert.equal(times[0], "10:00");
  });

  it("offers nothing once the day has gone", async () => {
    assert.deepEqual(
      (await slotsOn(DATE, { now: instantOf(DATE, "23:00") })).data,
      [],
    );
  });

  it("reads the clock once, from the caller", async () => {
    const now = instantOf(DATE, "12:00");

    assert.deepEqual(
      (await slotsOn(DATE, { now })).data,
      (await slotsOn(DATE, { now })).data,
    );
  });
});

describe("daylight saving, both directions", () => {
  before(clearDay);

  it("skips a start that does not occur when the clocks spring forward", async () => {
    await setWindow(SPRING_DATE, "01:00", "05:00");

    const times = localTimes((await slotsOn(SPRING_DATE)).data);

    assert.deepEqual(times, ["01:00", "01:30", "03:00", "03:30", "04:00"]);
  });

  it("keeps a slot that starts before the jump, ending it after", async () => {
    const [first] = (await slotsOn(SPRING_DATE)).data;

    assert.equal(first.startsAt.toISOString(), "2027-03-14T06:00:00.000Z");
    assert.equal(first.endsAt.toISOString(), "2027-03-14T07:00:00.000Z");
    assert.equal(localTimeOf(first.endsAt), "03:00");
  });

  it("keeps consecutive starts one interval apart in UTC across the jump", async () => {
    const slots = (await slotsOn(SPRING_DATE)).data;

    assert.equal(
      slots[1].startsAt.getTime() - slots[0].startsAt.getTime(),
      1800000,
    );
    assert.equal(
      slots[2].startsAt.getTime() - slots[1].startsAt.getTime(),
      1800000,
      "01:30 EST to 03:00 EDT is thirty real minutes",
    );
  });

  it("takes the first occurrence of a start that happens twice", async () => {
    await setWindow(AUTUMN_DATE, "00:30", "03:00");

    const slots = (await slotsOn(AUTUMN_DATE)).data;

    assert.deepEqual(localTimes(slots), ["00:30", "01:00", "01:30", "02:00"]);
    assert.equal(
      slots
        .find((slot) => localTimeOf(slot.startsAt) === "01:00")
        .startsAt.toISOString(),
      "2027-11-07T05:00:00.000Z",
    );
  });

  it("and a slot spanning the fall-back lasts its real duration", async () => {
    const spanning = (await slotsOn(AUTUMN_DATE)).data.find(
      (slot) => localTimeOf(slot.startsAt) === "01:00",
    );

    assert.equal(spanning.endsAt.toISOString(), "2027-11-07T06:00:00.000Z");
    assert.equal(
      spanning.endsAt.getTime() - spanning.startsAt.getTime(),
      3600000,
    );
    assert.equal(
      localTimeOf(spanning.endsAt),
      "01:00",
      "the second occurrence",
    );
  });

  it("ends the last slot of the day on the window close", async () => {
    const slots = (await slotsOn(AUTUMN_DATE)).data;

    assert.equal(slots.at(-1).endsAt.toISOString(), "2027-11-07T08:00:00.000Z");
    assert.equal(localTimeOf(slots.at(-1).endsAt), "03:00");
  });
});

describe("the known schema limitation, made loud", () => {
  before(async () => {
    await clearDay();
    await setWeekly(NEXT_WEEKDAY, "00:00", "02:00");
  });

  it("reports a booking that reaches into the day from the one before it", async () => {
    const straddling = await addBooking({
      serviceId: observed.plain.id,
      startsAt: instantOf(DATE, "23:30"),
      endsAt: instantOf(NEXT_DATE, "00:30"),
      status: "confirmed",
    });

    assert.equal(localDateOf(straddling.startsAt), DATE);
    assert.equal(localDateOf(straddling.endsAt), NEXT_DATE);

    const collected = collector();
    await slotsOn(NEXT_DATE, collected);

    assert.equal(collected.findings.length, 1);
    assert.deepEqual(collected.findings[0], {
      kind: "booking_outside_local_day",
      bookingId: straddling.id,
      askedFor: NEXT_DATE,
      localStartDate: DATE,
      localEndDate: NEXT_DATE,
    });
  });

  it("still blocks with it, because that is what the database would do", async () => {
    assert.deepEqual(localTimes((await slotsOn(NEXT_DATE, collector())).data), [
      "00:30",
      "01:00",
    ]);
  });

  it("does not report a booking that stays inside the local day", async () => {
    await db.delete(schema.bookings);
    await addBooking({
      serviceId: observed.plain.id,
      startsAt: instantOf(NEXT_DATE, "01:00"),
      endsAt: instantOf(NEXT_DATE, "01:30"),
      status: "confirmed",
    });

    const collected = collector();
    await slotsOn(NEXT_DATE, collected);

    assert.deepEqual(collected.findings, []);
  });

  it("throws when an exception block holds instants that are not on its own date", async () => {
    await db.delete(schema.bookings);
    await setExceptions([
      {
        date: DATE,
        startsAt: instantOf(NEXT_DATE, "09:00"),
        endsAt: instantOf(NEXT_DATE, "12:00"),
      },
    ]);

    await assert.rejects(
      () => slotsOn(DATE),
      (error) =>
        error instanceof SlotGridError && error.reason === "block_off_date",
    );
  });

  it("throws when a stored duration does not fit the grid", async () => {
    await setExceptions([]);
    const offGrid = await addService({ name: "Legacy", durationMinutes: 45 });

    await assert.rejects(
      () => slotsOn(DATE, { serviceId: offGrid.id }),
      (error) =>
        error instanceof SlotGridError && error.reason === "duration_off_grid",
    );
  });
});

describe("agreement with the database", () => {
  before(async () => {
    await clearDay();
    await setWeekly(WEEKDAY, "09:00", "17:00");
  });

  it("blocks with exactly the statuses the exclusion constraint names", async () => {
    const result = await db.execute(
      sql`select pg_get_constraintdef(oid) as definition from pg_constraint where conname = 'bookings_no_overlap'`,
    );
    const definition = result.rows[0].definition;

    assert.deepEqual([...BLOCKING_BOOKING_STATUSES], ["pending", "confirmed"]);
    assert.match(definition, /EXCLUDE USING gist/);
    assert.match(definition, /'pending'/);
    assert.match(definition, /'confirmed'/);
    assert.ok(!definition.includes("cancelled"));
    assert.ok(!definition.includes("expired"));
  });

  it("offers only slots the exclusion constraint would accept", async () => {
    observed.before = await counts();

    const result = await slotsOn(DATE);

    assert.equal(result.data.length, 15);

    for (const slot of result.data) {
      await trialInsert(slot);
    }
  });

  it("wrote nothing while answering", async () => {
    assert.deepEqual(await counts(), observed.before);
  });
});

describe("why a day has nothing to offer", () => {
  before(clearDay);

  const readOn = (date, options = {}) =>
    readSlots(
      { serviceId: options.serviceId ?? observed.plain.id, date },
      { now: NOW, onInconsistency: () => {}, ...options },
    );

  const bookTheDay = () =>
    addBooking({
      serviceId: observed.plain.id,
      startsAt: instantOf(DATE, "09:00"),
      endsAt: instantOf(DATE, "10:00"),
      status: "confirmed",
    });

  // One hour for a service that lasts one, so the day holds a single candidate and a single booking
  // is enough to take the whole of it.
  async function singleSlotDay() {
    await db.delete(schema.bookings);
    await setExceptions([]);
    await setWeekly(WEEKDAY, "09:00", "10:00");
  }

  async function ordinaryDay() {
    await db.delete(schema.bookings);
    await setExceptions([]);
    await setWeekly(WEEKDAY, "09:00", "17:00");
  }

  it("names a date an exception closed", async () => {
    await singleSlotDay();
    await setExceptions([{ date: DATE, startsAt: null, endsAt: null }]);

    assert.deepEqual(await readOn(DATE), {
      ok: true,
      data: { slots: [], empty: "closed_date" },
    });
  });

  it("outranks the clock and the bookings, because the date itself is closed", async () => {
    await singleSlotDay();
    await bookTheDay();
    await setExceptions([{ date: DATE, startsAt: null, endsAt: null }]);

    const read = await readOn(DATE, { now: instantOf(DATE, "23:00") });

    assert.equal(read.data.empty, "closed_date");
  });

  it("names a weekday nobody wrote hours for", async () => {
    await db.delete(schema.bookings);
    await setExceptions([]);
    // Hours exist, for a different weekday, so it is the weekday that leaves the day empty.
    await setWeekly(NEXT_WEEKDAY, "09:00", "17:00");

    assert.equal((await readOn(DATE)).data.empty, "no_hours");
  });

  it("names a day whose hours this service does not fit", async () => {
    await db.delete(schema.bookings);
    await setExceptions([]);
    await setWeekly(WEEKDAY, "09:00", "09:45");

    const read = await readOn(DATE);

    assert.equal(read.data.empty, "no_hours");
    assert.deepEqual(read.data.slots, []);
  });

  it("names a day whose every candidate has already started", async () => {
    await singleSlotDay();

    const read = await readOn(DATE, { now: instantOf(DATE, "09:30") });

    assert.equal(read.data.empty, "all_past");
    assert.deepEqual(read.data.slots, []);
  });

  it("outranks a booking, because a day that has gone cannot be booked", async () => {
    await singleSlotDay();
    await bookTheDay();

    const read = await readOn(DATE, { now: instantOf(DATE, "09:30") });

    assert.equal(read.data.empty, "all_past");
  });

  it("names a day whose remaining candidates are all taken", async () => {
    await singleSlotDay();
    await bookTheDay();

    const read = await readOn(DATE);

    assert.equal(read.data.empty, "fully_booked");
    assert.deepEqual(read.data.slots, []);
  });

  it("gives no reason while a slot is left", async () => {
    await singleSlotDay();

    const read = await readOn(DATE);

    assert.equal(read.data.empty, null);
    assert.equal(read.data.slots.length, 1);
  });

  it("gives no reason while some slots are left, though others are taken", async () => {
    await ordinaryDay();
    await addBooking({
      serviceId: observed.plain.id,
      startsAt: instantOf(DATE, "10:00"),
      endsAt: instantOf(DATE, "11:00"),
      status: "confirmed",
    });

    const read = await readOn(DATE);

    assert.equal(read.data.empty, null);
    assert.ok(read.data.slots.length > 0);
    assert.ok(!localTimes(read.data.slots).includes("10:00"));
  });

  it("reports no day reason for a service the catalogue has retired", async () => {
    await ordinaryDay();

    const read = await readOn(DATE, { serviceId: observed.inactive.id });

    assert.deepEqual(read.data, { slots: [], empty: null });
  });

  it("gives the same slots as the read that cannot say why", async () => {
    await singleSlotDay();
    await bookTheDay();

    assert.deepEqual(
      (await slotsOn(DATE)).data,
      (await readOn(DATE)).data.slots,
    );

    await db.delete(schema.bookings);

    const reasons = await readOn(DATE);

    assert.equal(reasons.data.empty, null);
    assert.deepEqual((await slotsOn(DATE)).data, reasons.data.slots);
  });
});

// The exported predicate and the refusal inside readSlots are one question asked in two places, so
// they are checked against each other rather than each against a hardcoded answer of its own.
describe("whether a duration fits the grid", () => {
  it("accepts a duration that is a whole number of steps", () => {
    assert.equal(fitsSlotGrid(60, 30), true);
    assert.equal(fitsSlotGrid(45, 45), true);
    assert.equal(fitsSlotGrid(45, 15), true);
    assert.equal(fitsSlotGrid(60, 1), true);
  });

  // In either direction: a duration shorter than the step cannot start on it either, since the
  // first slot it could occupy would end before the step is over.
  it("refuses a duration that is not", () => {
    assert.equal(fitsSlotGrid(45, 30), false);
    assert.equal(fitsSlotGrid(30, 45), false);
    assert.equal(fitsSlotGrid(90, 40), false);
  });

  it("agrees with the refusal readSlots answers the same pair with", async () => {
    await setExceptions([]);
    const offGrid = await addService({ name: "Legacy", durationMinutes: 45 });
    const onGrid = await addService({ name: "Neat", durationMinutes: 60 });

    assert.equal(fitsSlotGrid(45, INTERVAL), false);
    await assert.rejects(
      () => slotsOn(DATE, { serviceId: offGrid.id }),
      (error) =>
        error instanceof SlotGridError && error.reason === "duration_off_grid",
    );

    assert.equal(fitsSlotGrid(60, INTERVAL), true);
    assert.equal((await slotsOn(DATE, { serviceId: onGrid.id })).ok, true);
  });
});

describe("the executor a caller hands over", () => {
  before(async () => {
    await clearDay();
    await setWeekly(WEEKDAY, "09:00", "17:00");
  });

  const read = (extra) =>
    readSlots(
      { serviceId: observed.plain.id, date: DATE },
      { now: NOW, onInconsistency: () => {}, ...extra },
    );

  it("answers the same slots inside a transaction as outside it", async () => {
    const outside = await read();
    const inside = await db.transaction((tx) => read({ executor: tx }));

    assert.equal(outside.ok, true);
    assert.equal(inside.ok, true);
    assert.deepEqual(
      localTimes(inside.data.slots),
      localTimes(outside.data.slots),
    );
  });

  // The point of the seam, and the only proof that is not a tautology: a read on the pool cannot see
  // an uncommitted row, so a slot missing here means the executor was used rather than ignored.
  it("reads what its own transaction wrote before that write is committed", async () => {
    let inside;

    try {
      await db.transaction(async (tx) => {
        await tx.insert(schema.bookings).values({
          serviceId: observed.plain.id,
          startsAt: instantOf(DATE, "10:00"),
          endsAt: instantOf(DATE, "11:00"),
          customerName: "Uncommitted",
          customerEmail: "uncommitted@example.com",
          customerPhone: "0000000000",
          status: "confirmed",
          holdExpiresAt: null,
        });

        inside = await read({ executor: tx });

        throw ROLLBACK;
      });
    } catch (error) {
      if (error !== ROLLBACK) {
        throw error;
      }
    }

    assert.equal(inside.ok, true);
    assert.ok(
      !localTimes(inside.data.slots).includes("10:00"),
      "the transaction's own booking blocks the slot it occupies",
    );

    const outside = await read();

    assert.ok(
      localTimes(outside.data.slots).includes("10:00"),
      "the transaction rolled back, so a read on the pool sees no such booking",
    );
  });
});
describe("the sweep the read runs first", () => {
  before(async () => {
    await clearDay();
    await setWeekly(WEEKDAY, "09:00", "17:00");
  });

  // 09:00 where the business is: every hold expiring before it has lapsed, and a 10:00 slot is
  // still ahead, so a swept hold gives its slot back on the same day the sweep ran.
  const SWEEP_NOW = instantOf(DATE, "09:00");

  const pendingHold = (opens, closes, expiresAt) =>
    addBooking({
      serviceId: observed.plain.id,
      startsAt: instantOf(DATE, opens),
      endsAt: instantOf(DATE, closes),
      status: "pending",
      holdExpiresAt: instantOf(DATE, expiresAt),
    });

  const rowOf = async (booking) => {
    const [row] = await db
      .select()
      .from(schema.bookings)
      .where(eq(schema.bookings.id, booking.id));

    return row;
  };

  it("expires every lapsed hold and leaves everything else alone", async () => {
    await db.delete(schema.bookings);

    await pendingHold("10:00", "11:00", "08:00");
    await pendingHold("11:00", "12:00", "08:30");
    await pendingHold("12:00", "13:00", "08:59");
    const live = await pendingHold("13:00", "14:00", "18:00");
    const confirmed = await addBooking({
      serviceId: observed.plain.id,
      startsAt: instantOf(DATE, "14:00"),
      endsAt: instantOf(DATE, "15:00"),
      status: "confirmed",
    });
    const cancelled = await addBooking({
      serviceId: observed.plain.id,
      startsAt: instantOf(DATE, "15:00"),
      endsAt: instantOf(DATE, "16:00"),
      status: "cancelled",
    });

    assert.equal(await expireStaleHolds(SWEEP_NOW), 3);

    const [stillLive, stillConfirmed, stillCancelled] = await Promise.all([
      rowOf(live),
      rowOf(confirmed),
      rowOf(cancelled),
    ]);

    assert.equal(stillLive.status, "pending", "its time has not passed");
    assert.equal(
      stillLive.holdExpiresAt.getTime(),
      live.holdExpiresAt.getTime(),
    );
    assert.equal(stillConfirmed.status, "confirmed");
    assert.equal(stillCancelled.status, "cancelled");
    assert.equal(stillCancelled.holdExpiresAt, null);
  });

  it("says when it swept, so the row carries its own history", async () => {
    await db.delete(schema.bookings);
    const lapsed = await pendingHold("10:00", "11:00", "08:00");
    const before = (await rowOf(lapsed)).updatedAt;

    await new Promise((resolve) => setTimeout(resolve, 5));
    await expireStaleHolds(SWEEP_NOW);

    assert.ok((await rowOf(lapsed)).updatedAt > before, "updated_at moved");
  });

  it("costs one statement, and no read before it", async () => {
    await db.delete(schema.bookings);

    for (const [opens, closes] of [
      ["10:00", "11:00"],
      ["11:00", "12:00"],
      ["12:00", "13:00"],
    ]) {
      await pendingHold(opens, closes, "08:00");
    }

    const { result, statements } = await countedStatements(() =>
      expireStaleHolds(SWEEP_NOW),
    );

    assert.equal(result, 3);
    assert.equal(
      matching(statements, /^update "bookings"/i),
      1,
      textsOf(statements)[0],
    );
    assert.equal(
      matching(statements, /^select/i),
      0,
      "nothing is fetched to decide what to expire",
    );
  });

  it("answers zero the second time, and changes nothing", async () => {
    const before = await counts();

    assert.equal(await expireStaleHolds(SWEEP_NOW), 0);
    assert.deepEqual(await counts(), before);
  });

  it("runs before the grid is built, inside a transaction it owns", async () => {
    await db.delete(schema.bookings);
    await pendingHold("10:00", "11:00", "08:00");

    const { statements } = await countedStatements(() =>
      slotsOn(DATE, { now: SWEEP_NOW }),
    );
    const sent = textsOf(statements);

    assert.equal(matching(statements, /^begin/i), 1);
    assert.equal(matching(statements, /^commit/i), 1);

    const sweptAt = sent.findIndex((line) => /^update "bookings"/i.test(line));
    const readAt = sent.findIndex((line) => /^select/i.test(line));

    assert.equal(sweptAt, 1, "the sweep is the statement right after BEGIN");
    assert.ok(readAt > sweptAt, "every read follows the sweep");
  });

  // Order on the wire is not enough: a sweep sent from the pool would still fall between this
  // transaction's BEGIN and COMMIT in a flat list, while running outside it. The connection the
  // statement went out on is what settles it, so that is what this reads.
  it("sends the sweep on the same connection as the transaction around it", async () => {
    await db.delete(schema.bookings);
    await pendingHold("10:00", "11:00", "08:00");

    const { statements } = await countedStatements(() =>
      slotsOn(DATE, { now: SWEEP_NOW }),
    );
    const began = firstMatching(statements, /^begin/i);
    const committed = firstMatching(statements, /^commit/i);
    const swept = firstMatching(statements, /^update "bookings"/i);

    assert.ok(began && committed && swept, textsOf(statements).join(" | "));
    assert.equal(
      swept.client,
      began.client,
      "the sweep ran on the connection that began the transaction, not on the pool",
    );
    assert.equal(
      swept.client,
      committed.client,
      "and on the one that committed it",
    );
  });

  it("opens no transaction of its own when the caller handed one over", async () => {
    await db.delete(schema.bookings);
    await pendingHold("10:00", "11:00", "08:00");

    const statements = await db.transaction(async (tx) => {
      const counted = await countedStatements(() =>
        slotsOn(DATE, { now: SWEEP_NOW, executor: tx }),
      );

      return textsOf(counted.statements);
    });

    assert.equal(matching(statements, /^begin/i), 0);
    assert.equal(matching(statements, /^commit/i), 0);
    assert.equal(
      matching(statements, /^update "bookings"/i),
      0,
      "the caller swept when it opened the transaction, so this read does not sweep again",
    );
  });
});
