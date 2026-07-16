"use strict";

// Calendar strings, with no database and no harness: these helpers are pure, so nothing else is
// allowed to be needed to check them.

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const { addDays, weekdayOf } = require("@/lib/dates");

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

describe("the weekday a calendar date falls on", () => {
  it("counts Sunday as zero, the way weekly_hours stores it", () => {
    assert.equal(weekdayOf("2027-06-13"), 0, "a Sunday");
    assert.equal(weekdayOf("2027-06-15"), 2, "a Tuesday");
    assert.equal(weekdayOf("2027-06-16"), 3, "a Wednesday");
    assert.equal(weekdayOf("2027-06-19"), 6, "a Saturday");
  });

  it("is unaffected by a daylight saving transition on that date", () => {
    assert.equal(
      weekdayOf("2027-03-14"),
      0,
      "America/New_York springs forward",
    );
    assert.equal(weekdayOf("2027-11-07"), 0, "America/New_York falls back");
  });

  it("advances by one for every day added", () => {
    let date = "2027-12-28";

    for (let step = 0; step < 10; step += 1) {
      assert.equal(weekdayOf(date), (weekdayOf("2027-12-28") + step) % 7, date);
      date = addDays(date, 1);
    }
  });

  it("refuses a date that is not a calendar date", () => {
    for (const value of [
      "2027-02-29",
      "2027-06-31",
      "2027-13-01",
      "2027-00-10",
      "2027-6-15",
      "15-06-2027",
      "tomorrow",
      "",
    ]) {
      assert.throws(() => weekdayOf(value), RangeError, value);
    }
  });
});

describe("moving a calendar date by whole days", () => {
  it("crosses a month boundary in both directions", () => {
    assert.equal(addDays("2027-06-30", 1), "2027-07-01");
    assert.equal(addDays("2027-07-01", -1), "2027-06-30");
    assert.equal(addDays("2027-01-31", 1), "2027-02-01");
  });

  it("crosses a year boundary in both directions", () => {
    assert.equal(addDays("2027-12-31", 1), "2028-01-01");
    assert.equal(addDays("2028-01-01", -1), "2027-12-31");
  });

  it("knows which years have a 29th of February", () => {
    assert.equal(addDays("2028-02-28", 1), "2028-02-29", "2028 is a leap year");
    assert.equal(addDays("2028-02-29", 1), "2028-03-01");
    assert.equal(addDays("2027-02-28", 1), "2027-03-01", "2027 is not");
    assert.equal(
      addDays("2100-02-28", 1),
      "2100-03-01",
      "a century that is not",
    );
    assert.equal(addDays("2000-02-28", 1), "2000-02-29", "a century that is");
  });

  it("moves by more than a day, forwards and back", () => {
    assert.equal(addDays("2027-06-15", 7), "2027-06-22");
    assert.equal(addDays("2027-06-22", -7), "2027-06-15");
    assert.equal(
      addDays("2027-06-15", 365),
      "2028-06-14",
      "2028 is a leap year",
    );
  });

  it("returns the same date for zero days", () => {
    assert.equal(addDays("2027-06-15", 0), "2027-06-15");
  });

  it("always returns a plain calendar date", () => {
    let date = "2027-11-05";

    for (let step = 0; step < 400; step += 1) {
      assert.match(date, CALENDAR_DATE, date);
      date = addDays(date, 1);
    }
  });

  it("refuses a date that is not a calendar date", () => {
    assert.throws(() => addDays("2027-02-29", 1), RangeError);
    assert.throws(() => addDays("2027-06-31", -1), RangeError);
    assert.throws(() => addDays("yesterday", 1), RangeError);
  });

  it("refuses a number of days that is not a whole number", () => {
    assert.throws(() => addDays("2027-06-15", 0.5), RangeError);
    assert.throws(() => addDays("2027-06-15", Number.NaN), RangeError);
  });
});
