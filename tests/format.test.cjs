"use strict";

// Money and durations as text, with no database and no harness: the module takes values and a
// locale, so every expectation here is pinned to a locale rather than to the machine's ICU data.

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const {
  formatDate,
  formatDuration,
  formatPrice,
  formatStoredPrice,
  formatZoneLabel,
  isKnownCurrency,
} = require("@/lib/format");

// The default the module documents, restated so a change to it has to change these cases too.
const EN_US = "en-US";

// Runs with the console collected, so silence is asserted rather than read off the output.
function watched(run) {
  const warnings = [];
  const original = console.warn;
  console.warn = (message) => warnings.push(String(message));

  try {
    return { text: run(), warnings };
  } finally {
    console.warn = original;
  }
}

describe("a price from an integer count of minor units", () => {
  it("divides by the exponent the code declares", () => {
    assert.match(formatPrice(123_450, "INR", EN_US), /1,234\.50/);
  });

  it("does not divide a code that has no minor unit", () => {
    const text = formatPrice(1234, "JPY", EN_US);

    assert.match(text, /1,234/);
    assert.ok(!text.includes("12.34"), "1234 yen is not 12.34 of anything");
  });

  it("divides by a thousand for a code with three decimals", () => {
    assert.match(formatPrice(1234, "KWD", EN_US), /1\.234/);
  });

  it("keeps the code's decimals on a zero price", () => {
    assert.match(formatPrice(0, "INR", EN_US), /0\.00/);
    assert.ok(!formatPrice(0, "JPY", EN_US).includes("."));
  });

  it("shows a customer nothing at all for a code Intl has no exponent for", () => {
    // Well formed and still no good: Intl formats XYZ by assuming two decimals, which would show
    // 1,234.50 of a unit nobody has defined. No amount beats one invented that way, so the page
    // says the price is unavailable and the stored integer stays where a person can act on it.
    const { text, warnings } = watched(() =>
      formatPrice(123_450, "XYZ", EN_US),
    );

    assert.equal(text, null);
    assert.equal(formatStoredPrice(123_450, "XYZ"), "XYZ 123450");
    assert.ok(
      !formatStoredPrice(123_450, "XYZ").includes("1,234.50"),
      "the stored label is the integer, undivided",
    );
    assert.deepEqual(
      warnings,
      [],
      "the reader reports this once per render, not the formatter once per row",
    );
  });

  it("shows a customer nothing when the stored value was padded", () => {
    // char(3) pads a short value, and the padding reaches JavaScript, so this is a stored row.
    const { text, warnings } = watched(() => formatPrice(1234, "IN ", EN_US));

    assert.equal(text, null);
    assert.equal(formatStoredPrice(1234, "IN "), "IN 1234");
    assert.deepEqual(warnings, []);
  });

  it("shows a customer nothing when there is no code at all", () => {
    const { text, warnings } = watched(() => formatPrice(1234, "", EN_US));

