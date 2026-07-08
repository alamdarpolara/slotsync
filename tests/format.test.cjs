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

    assert.equal(text, null);
    assert.equal(formatStoredPrice(1234, ""), "1234");
    assert.deepEqual(warnings, []);
  });

  it("leaves the separators to the locale and the amount alone", () => {
    assert.match(formatPrice(123_450, "INR", "de-DE"), /1\.234,50/);
    assert.match(formatPrice(100_000_000, "INR", "en-IN"), /10,00,000\.00/);
  });

  it("uses the documented locale when the caller does not name one", () => {
    assert.equal(
      formatPrice(123_450, "INR"),
      formatPrice(123_450, "INR", EN_US),
    );
  });
});

describe("which currency codes have an exponent to divide by", () => {
  // The money half of the module, cut out by anchors so a refactor that moves them fails here
  // instead of quietly scanning nothing.
  const source = readFileSync(
    join(__dirname, "..", "src", "lib", "format.ts"),
    "utf8",
  );
  const start = source.indexOf("const KNOWN_CURRENCY_CODES");
  const end = source.indexOf("// Whole unit names");
  const moneyHalf = source.slice(start, end);

  it("knows the codes in circulation and not the ones that are not", () => {
    for (const code of ["INR", "USD", "JPY", "KWD", "CLP", "BHD"]) {
      assert.equal(isKnownCurrency(code), true, code);
    }

    for (const code of ["XYZ", "AAA", "XTS", "XAU"]) {
      assert.equal(isKnownCurrency(code), false, code);
    }
  });

  it("treats a padded, lower-case, over-long or empty value as unknown", () => {
    for (const code of ["IN ", "inr", "INRR", "", "123"]) {
      assert.equal(isKnownCurrency(code), false, JSON.stringify(code));
    }
  });

  it("names no currency code in its own source", () => {
    assert.ok(moneyHalf.length > 400, "the money half was found");

    // String literals only: the comments name INR, JPY and KWD in prose, which is documentation
    // rather than a rule the code follows.
    const literals = [
      ...moneyHalf.matchAll(/"([^"]*)"|'([^']*)'|`([^`]*)`/g),
    ].map((match) => match[1] ?? match[2] ?? match[3] ?? "");

    assert.deepEqual(
      literals.filter((value) => /^[A-Z]{3}$/.test(value)),
      [],
      "a code list in this file could only drift from Intl's",
    );
    assert.match(moneyHalf, /Intl\.supportedValuesOf\("currency"\)/);
  });

  it("formats every code Intl supports, taking each exponent from Intl", () => {
    const codes = Intl.supportedValuesOf("currency");

    assert.ok(codes.length > 100, `${codes.length} codes`);

    const exponents = new Set();

    for (const code of codes) {
      assert.equal(isKnownCurrency(code), true, code);

      const formatter = new Intl.NumberFormat(EN_US, {
        style: "currency",
        currency: code,
      });
      const digits = formatter.resolvedOptions().maximumFractionDigits;

      exponents.add(digits);
      assert.equal(
        formatPrice(123_456, code, EN_US),
        formatter.format(123_456 / 10 ** digits),
        code,
      );
    }

    // Three different exponents across the catalogue, none of them written down here.
    assert.deepEqual([...exponents].sort(), [0, 2, 3]);
  });

  it("leaves a yen amount whole", () => {
    assert.equal(formatPrice(1234, "JPY", EN_US), "¥1,234");
    assert.equal(formatPrice(0, "JPY", EN_US), "¥0");
  });

  it("does the same for zero-decimal codes this file never mentions", () => {
    // A code Intl shows as its own symbol is separated from the amount by a no-break space, which
    // is ICU's punctuation rather than this module's: the stored label below uses a plain one.
    assert.equal(formatPrice(123_456, "CLP", EN_US), "CLP\u00A0123,456");
    assert.equal(formatPrice(123_456, "RWF", EN_US), "RWF\u00A0123,456");
  });

  it("divides by a thousand for three-decimal codes it never mentions either", () => {
    assert.equal(formatPrice(123_456, "BHD", EN_US), "BHD\u00A0123.456");
    assert.equal(formatPrice(123_456, "OMR", EN_US), "OMR\u00A0123.456");
  });

  it("puts a plain space in the stored label, so the two are distinguishable", () => {
    const stored = formatStoredPrice(123_450, "XYZ");

    assert.ok(!stored.includes("\u00A0"), JSON.stringify(stored));
    assert.equal(stored, "XYZ 123450");
  });
});

describe("a duration from a count of minutes", () => {
  it("names half an hour in minutes", () => {
    assert.equal(formatDuration(30), "30 minutes");
  });

  it("names an hour as an hour, not as sixty minutes", () => {
    assert.equal(formatDuration(60), "1 hour");
  });

  it("names both parts of an hour and a half", () => {
    assert.equal(formatDuration(90), "1 hour 30 minutes");
  });

  it("leaves out a part that is zero", () => {
    assert.equal(formatDuration(45), "45 minutes");
    assert.equal(formatDuration(120), "2 hours");
    assert.equal(formatDuration(0), "0 minutes");
  });

  it("follows the locale in the unit names too", () => {
    assert.equal(formatDuration(90, "de-DE"), "1 Stunde 30 Minuten");
  });
});

describe("a local date as a full day", () => {
  it("names the weekday, the month and the year", () => {
    assert.equal(formatDate("2027-06-15", EN_US), "Tuesday, June 15, 2027");
  });

  it("keeps the day it was given across a year boundary", () => {
    // A bare date parsed in the host's zone would show the 31st of December where the process runs
    // west of UTC, so the year boundary is where a shift would be visible.
    assert.equal(formatDate("2027-01-01", EN_US), "Friday, January 1, 2027");
    assert.equal(
      formatDate("2026-12-31", EN_US),
      "Thursday, December 31, 2026",
    );
  });

  it("follows the locale in the day and month names", () => {
    assert.equal(formatDate("2027-06-15", "de-DE"), "Dienstag, 15. Juni 2027");
  });

  it("refuses something that is not a date at all", () => {
    assert.throws(() => formatDate("banana", EN_US), RangeError);
    assert.throws(() => formatDate("", EN_US), RangeError);
  });
});

describe("a zone named with the offset it has at an instant", () => {
  const KOLKATA = "Asia/Kolkata";
  const NEW_YORK = "America/New_York";

  it("gives the long name and the offset together", () => {
    assert.equal(
      formatZoneLabel(KOLKATA, new Date("2027-06-15T06:30:00Z"), EN_US),
      "India Standard Time (GMT+05:30)",
    );
  });

  it("answers with the offset that instant has, not the zone's usual one", () => {
    assert.equal(
      formatZoneLabel(NEW_YORK, new Date("2027-01-15T17:00:00Z"), EN_US),
      "Eastern Standard Time (GMT-05:00)",
    );
    assert.equal(
      formatZoneLabel(NEW_YORK, new Date("2027-06-15T16:00:00Z"), EN_US),
      "Eastern Daylight Time (GMT-04:00)",
    );
  });

  it("does not repeat an offset that already is the name", () => {
    assert.equal(
      formatZoneLabel("Etc/GMT-5", new Date("2027-06-15T07:00:00Z"), EN_US),
      "GMT+05:00",
    );
  });

  it("refuses a zone Intl does not know rather than guessing", () => {
    assert.throws(
      () =>
        formatZoneLabel(
          "Mars/Olympus",
          new Date("2027-06-15T12:00:00Z"),
          EN_US,
        ),
      RangeError,
    );
  });
});
