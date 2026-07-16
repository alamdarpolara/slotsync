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

describe("how a zone reads on one of its own days", () => {
  it("names the zone with the offset that day has", () => {
    assert.equal(
      zoneLabelFor(KOLKATA, "2027-06-15"),
      "India Standard Time (GMT+05:30)",
    );
  });

  it("follows the day asked about, not the season it is called in", () => {
    assert.equal(
      zoneLabelFor(NEW_YORK, "2027-06-15"),
      "Eastern Daylight Time (GMT-04:00)",
    );
    assert.equal(
      zoneLabelFor(NEW_YORK, "2027-01-15"),
      "Eastern Standard Time (GMT-05:00)",
    );
  });

  it("answers with the zone's own name for a day that zone skipped", () => {
    // Apia went from the 29th of December 2011 to the 31st, so noon on the 30th never occurred and
    // no offset can be sampled for it. Naming the zone is honest; inventing an hour is not.
    assert.equal(zoneLabelFor("Pacific/Apia", "2011-12-30"), "Pacific/Apia");
  });
});
