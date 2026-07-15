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

describe("an overlapping third block", () => {
  it("is refused", async () => {
    observed.beforeOverlap = await counts();
    observed.overlap = await availabilityActions.addExceptionBlock({
      date: SPLIT_DATE,
      startsAt: "11:00",
      endsAt: "13:00",
    });

    assert.equal(observed.overlap.status, "invalid");
  });

  it("is refused as a validation error on the field the owner typed", () => {
    assert.equal(observed.overlap.issues.length, 1);
    assert.equal(observed.overlap.issues[0].path, "startsAt");
    assert.equal(observed.overlap.issues[0].code, "overlapping_block");
  });

  it("writes nothing", async () => {
    assert.deepEqual(await counts(), observed.beforeOverlap);
  });

  it("is returned rather than thrown as a 500", async () => {
    await assert.doesNotReject(() =>
      availabilityActions.addExceptionBlock({
        date: SPLIT_DATE,
        startsAt: "11:00",
        endsAt: "13:00",
      }),
    );
  });

  it("allows a block that starts exactly where another ends, so the day splits three ways", async () => {
    const touching = await availabilityActions.addExceptionBlock({
      date: SPLIT_DATE,
      startsAt: "12:00",
      endsAt: "14:00",
    });

    assert.equal(touching.status, "ok", JSON.stringify(touching));
    assert.equal(
      (await availabilityQueries.listExceptionBlocksOn(SPLIT_DATE)).length,
      3,
    );
  });
});

describe("closed dates, in both directions", () => {
  it("closes a date with a row that has no times", async () => {
    observed.closed = await availabilityActions.addExceptionBlock({
      date: CLOSED_DATE,
    });

    assert.equal(observed.closed.status, "ok", JSON.stringify(observed.closed));
  });

  it("stores a null pair for a closed date, never a magic range", () => {
    assert.equal(observed.closed.data.block.startsAt, null);
    assert.equal(observed.closed.data.block.endsAt, null);
  });

  it("CASE A: rejects an open block onto a date that is already closed", async () => {
    observed.beforeClosed = await counts();
    observed.ontoClosed = await availabilityActions.addExceptionBlock({
      date: CLOSED_DATE,
      startsAt: "09:00",
      endsAt: "10:00",
    });

    assert.equal(observed.ontoClosed.status, "invalid");
  });

  it("CASE A: names the closed date rather than the times", () => {
    assert.equal(observed.ontoClosed.issues[0].code, "already_closed");
    assert.equal(observed.ontoClosed.issues[0].path, "date");
  });

  it("CASE A: writes nothing", async () => {
    assert.deepEqual(await counts(), observed.beforeClosed);
  });

  it("CASE A: leaves the date holding exactly one row, still closed", async () => {
    const rows = await availabilityQueries.listExceptionBlocksOn(CLOSED_DATE);

    assert.equal(rows.length, 1);
    assert.equal(rows[0].startsAt, null);
  });

  it("CASE B: rejects a closed row onto a date that already has open blocks", async () => {
    observed.beforeOpen = await counts();
    observed.ontoOpen = await availabilityActions.addExceptionBlock({
      date: SPLIT_DATE,
    });

    assert.equal(observed.ontoOpen.status, "invalid");
  });

  it("CASE B: names the date and says it already has hours", () => {
    assert.equal(observed.ontoOpen.issues[0].code, "date_has_hours");
    assert.equal(observed.ontoOpen.issues[0].path, "date");
  });

  it("CASE B: writes nothing", async () => {
    assert.deepEqual(await counts(), observed.beforeOpen);
  });

  it("CASE B: leaves the date holding three open blocks and no closed row", async () => {
    const rows = await availabilityQueries.listExceptionBlocksOn(SPLIT_DATE);

    assert.equal(rows.length, 3);
    assert.ok(rows.every((row) => row.startsAt !== null));
  });
});

describe("the database constraint, bypassing every layer above it", () => {
  it("refuses a raw overlapping insert with SQLSTATE 23P01", async () => {
    observed.rawOverlap = await rawInsert(
      sql.raw(
        `insert into date_exceptions (date, starts_at, ends_at) values ('${SPLIT_DATE}', '2027-06-15T17:30:00Z', '2027-06-15T19:00:00Z')`,
      ),
    );

    assert.equal(observed.rawOverlap.code, "23P01");
  });

  it("names the exclusion constraint", () => {
    assert.equal(observed.rawOverlap.constraint, "date_exceptions_no_overlap");
  });

  it("leaves the date holding three blocks", async () => {
    assert.equal(
      (await availabilityQueries.listExceptionBlocksOn(SPLIT_DATE)).length,
      3,
    );
  });

  it("CASE C: refuses a raw second closed row on one date with SQLSTATE 23505", async () => {
    observed.rawClosed = await rawInsert(
      sql.raw(`insert into date_exceptions (date) values ('${CLOSED_DATE}')`),
    );

    assert.equal(observed.rawClosed.code, "23505");
  });

  it("CASE C: is refused by the partial unique index, not by Zod and not by the service layer", () => {
    assert.equal(
      observed.rawClosed.constraint,
      "date_exceptions_one_closed_per_date",
    );
  });

  it("CASE C: leaves the date holding one closed row", async () => {
    assert.equal(
      (await availabilityQueries.listExceptionBlocksOn(CLOSED_DATE)).length,
      1,
    );
  });

  it("refuses a raw one-sided range with SQLSTATE 23514", async () => {
    const failure = await rawInsert(
      sql.raw(
        "insert into date_exceptions (date, starts_at) values ('2027-06-21', '2027-06-21T13:00:00Z')",
      ),
    );

    assert.equal(failure.code, "23514");
  });

  it("refuses a raw inverted range with SQLSTATE 23514", async () => {
    const failure = await rawInsert(
      sql.raw(
        "insert into date_exceptions (date, starts_at, ends_at) values ('2027-06-22', '2027-06-22T15:00:00Z', '2027-06-22T14:00:00Z')",
      ),
    );

    assert.equal(failure.code, "23514");
  });

  it("added no row at all", async () => {
    assert.equal((await counts()).exceptions, 4);
  });
});

describe("weekly hours across a daylight saving transition", () => {
  it("finds a real spring-forward transition", (t) => {
    observed.spring = transitionIn("2027-03");

    assert.ok(observed.spring, "no transition found in 2027-03");
    t.diagnostic(
      `${TIMEZONE} springs forward on ${observed.spring.date}: offset ${observed.spring.from} to ${observed.spring.to} minutes`,
    );
  });

  it("finds a real fall-back transition", (t) => {
    observed.autumn = transitionIn("2027-11");

    assert.ok(observed.autumn, "no transition found in 2027-11");
    t.diagnostic(
      `${TIMEZONE} falls back on ${observed.autumn.date}: offset ${observed.autumn.from} to ${observed.autumn.to} minutes`,
    );
  });

  it("has one stored row governing both sides of the transition", () => {
    observed.dayBefore = shiftDays(observed.spring.date, -1);
    observed.dayAfter = shiftDays(observed.spring.date, 6);
    observed.weekday = weekdayOf(observed.dayBefore);

    assert.equal(
      weekdayOf(observed.dayAfter),
      observed.weekday,
      `${observed.dayBefore} and ${observed.dayAfter} are not the same weekday`,
    );
  });

  it("lets the owner replace the week", async () => {
    const result = await availabilityActions.updateWeeklyHours([
      { weekday: observed.weekday, hours: { opens: "09:00", closes: "17:00" } },
      { weekday: (observed.weekday + 1) % 7, hours: null },
    ]);

    assert.equal(result.status, "ok", JSON.stringify(result));
  });

  it("stores no row for a closed weekday", async () => {
    observed.week = await availabilityQueries.listWeeklyHours();

    assert.equal(observed.week.length, 1);
  });

  it("stores the open day as wall clock, with no UTC conversion", () => {
    assert.equal(observed.week[0].weekday, observed.weekday);
    assert.equal(observed.week[0].opens, "09:00:00");
    assert.equal(observed.week[0].closes, "17:00:00");
    observed.weekBefore = JSON.stringify(observed.week);
  });

  it("accepts the same wall clock on both sides of the transition", async () => {
    const earlier = await availabilityActions.addExceptionBlock({
      date: observed.dayBefore,
      startsAt: "09:00",
      endsAt: "17:00",
    });
    const later = await availabilityActions.addExceptionBlock({
      date: observed.dayAfter,
      startsAt: "09:00",
      endsAt: "17:00",
    });

    assert.equal(earlier.status, "ok", JSON.stringify(earlier));
    assert.equal(later.status, "ok", JSON.stringify(later));
    observed.instantBefore = earlier.data.block.startsAt;
    observed.instantAfter = later.data.block.startsAt;
  });

  it("stores two instants exactly one hour closer than a whole week apart", (t) => {
    t.diagnostic(
      `${observed.dayBefore} 09:00 local -> ${observed.instantBefore.toISOString()}; ${observed.dayAfter} 09:00 local -> ${observed.instantAfter.toISOString()}`,
    );

    assert.equal(
      observed.instantAfter.getTime() - observed.instantBefore.getTime(),
      7 * 86400000 - 3600000,
    );
  });

  it("stores offsets that differ by exactly one hour", () => {
    assert.equal(
      Math.abs(offsetOn(observed.dayBefore) - offsetOn(observed.dayAfter)),
      60,
    );
  });

  it("converts both instants back to the wall clock the owner entered", () => {
    assert.equal(
      time.utcToLocal(TIMEZONE, observed.instantBefore).time,
      "09:00",
    );
    assert.equal(
      time.utcToLocal(TIMEZONE, observed.instantAfter).time,
      "09:00",
    );
  });

  it("leaves the weekly hours row byte-identical after both dates were written", async () => {
    assert.equal(
      JSON.stringify(await availabilityQueries.listWeeklyHours()),
      observed.weekBefore,
    );
  });

  it("refuses a local time that never occurs", async () => {
    const result = await availabilityActions.addExceptionBlock({
      date: observed.spring.date,
      startsAt: "02:30",
      endsAt: "04:00",
    });

    assert.equal(result.status, "invalid");
    assert.equal(result.issues[0].code, "local_time_missing");
  });

  it("accepts a local time that occurs twice, and flags it", async () => {
    observed.ambiguous = await availabilityActions.addExceptionBlock({
      date: observed.autumn.date,
      startsAt: "01:00",
      endsAt: "01:30",
    });

    assert.equal(observed.ambiguous.status, "ok");
    assert.equal(observed.ambiguous.data.ambiguousLocalTime, true);
  });

  it("stores the earlier of the two instants", () => {
    assert.equal(
      observed.ambiguous.data.block.startsAt.toISOString(),
      `${observed.autumn.date}T05:00:00.000Z`,
    );
  });

  it("refuses an impossible weekday", async () => {
    observed.badWeek = await availabilityActions.updateWeeklyHours([
      { weekday: 9, hours: { opens: "09:00", closes: "10:00" } },
    ]);

    assert.equal(observed.badWeek.status, "invalid");
    assert.equal(observed.badWeek.issues[0].path, "0.weekday");
  });

  it("leaves the stored week alone after a refusal", async () => {
    assert.equal(
      JSON.stringify(await availabilityQueries.listWeeklyHours()),
      observed.weekBefore,
    );
  });
});
