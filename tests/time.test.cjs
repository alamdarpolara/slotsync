"use strict";

// The timezone boundary, with no database and no harness: these are pure functions over Intl, and
// the point of the file is that the answer depends on the timezone asked about and the instant
// given, never on the timezone the process happens to be running in.

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const { todayIn, zoneLabelFor } = require("@/services/time");

const NEW_YORK = "America/New_York";
const KOLKATA = "Asia/Kolkata";
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

describe("today where the business is", () => {
  it("turns over at local midnight, not at midnight UTC", () => {
    assert.equal(
      todayIn(NEW_YORK, new Date("2027-06-15T03:59:00Z")),
      "2027-06-14",
    );
    assert.equal(
      todayIn(NEW_YORK, new Date("2027-06-15T04:00:00Z")),
      "2027-06-15",
    );
  });

  it("turns over at the half hour in a zone offset by one", () => {
    assert.equal(
      todayIn(KOLKATA, new Date("2027-06-14T18:29:00Z")),
      "2027-06-14",
    );
    assert.equal(
      todayIn(KOLKATA, new Date("2027-06-14T18:30:00Z")),
      "2027-06-15",
    );
  });

  it("answers for the timezone asked about, so one instant gives two dates", () => {
    const instant = new Date("2027-06-15T03:59:00Z");

    assert.equal(todayIn(NEW_YORK, instant), "2027-06-14");
    assert.equal(todayIn(KOLKATA, instant), "2027-06-15");
    assert.equal(todayIn("UTC", instant), "2027-06-15");
  });

  it("does not change the instant it was given", () => {
    const instant = new Date("2027-06-15T03:59:00Z");
    const before = instant.getTime();

    todayIn(NEW_YORK, instant);

    assert.equal(instant.getTime(), before);
  });

  it("falls back to the wall clock when no instant is given", () => {
    const before = new Date();
    const date = todayIn(NEW_YORK);
    const after = new Date();

    assert.match(date, CALENDAR_DATE);
    // Either side of the call, so a midnight crossing during it cannot make the case flaky.
    assert.ok(
      [todayIn(NEW_YORK, before), todayIn(NEW_YORK, after)].includes(date),
      `${date} is neither ${todayIn(NEW_YORK, before)} nor ${todayIn(NEW_YORK, after)}`,
    );
  });
});

