"use strict";

// The three customer details, the one region rule, and the two maskers. No database and no harness:
// this is a pure module, and the claims are about what a string becomes and what is refused.
//
// Five things are settled here:
//
//   1. each field trims, and the email folds case, so what is stored is the value an index can use as
//      a customer history rather than the value somebody typed;
//   2. a bare national number is read in the region the business's TIMEZONE implies — the same ten
//      digits becoming +91… under one zone and +1… under another is the case that proves the region is
//      read and not hardcoded;
//   3. a zone the table does not know refuses the bare form and asks for the international one, rather
//      than guessing a dialling code, and the international form works under every zone including those;
//   4. every refusal names the field and describes the requirement, and not one of them carries the
//      digits or the address that was typed;
//   5. the maskers are total — there is no input for which either hands back the value it was given.
//
// The region table is keyed by canonical zone rather than by spelling, and three cases below are about
// that alone: `Asia/Kolkata` and `Asia/Calcutta` are one place, `US/Eastern` and `America/New_York`
// are one place, and `Etc/UTC` and `UTC` are one place that implies no country at all.

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const {
  canonicalTimezone,
  customerDetailsSchema,
  customerEmailSchema,
  customerNameSchema,
  maskEmail,
  maskPhone,
  parseWith,
  payRequestSchema,
  readCustomerPhone,
  regionForTimezone,
} = require("@/validation");

const INDIA = "Asia/Kolkata";
const INDIA_CANONICAL = "Asia/Calcutta";
const NEW_YORK = "America/New_York";
const NO_REGION = "UTC";
const NOT_IN_TABLE = "Europe/London";

// The three details as a form would post them: text, because a form field is text.
const details = (overrides = {}) => ({
  customerName: "Ada Lovelace",
  customerEmail: "ada@example.com",
  customerPhone: "+919876543210",
  ...overrides,
});

const parseDetails = (timezone, overrides) =>
  parseWith(customerDetailsSchema(timezone), details(overrides));

// The issues for one field, as the path the schema names it by.
const issuesFor = (result, path) =>
  result.ok ? [] : result.issues.filter((issue) => issue.path === path);

describe("the name", () => {
  it("is trimmed, and a hundred characters is the longest it can be", () => {
    assert.deepEqual(parseWith(customerNameSchema, "  Ada Lovelace  "), {
      ok: true,
      data: "Ada Lovelace",
    });

    const longest = "a".repeat(100);

    assert.deepEqual(parseWith(customerNameSchema, longest), {
      ok: true,
      data: longest,
    });

    const tooLong = parseWith(customerNameSchema, "a".repeat(101));

    assert.equal(tooLong.ok, false);
    assert.equal(tooLong.issues.length, 1);
    assert.match(tooLong.issues[0].message, /100 characters or fewer/);
  });

  it("refuses empty, whitespace-only, and a string of digits", () => {
    for (const [input, expected] of [
      ["", /Must not be empty/],
      ["   ", /Must not be empty/],
      // The one mistake three fields side by side reliably produce: a phone number in the name
      // column, which would leave the booking with no name and a number in the wrong place.
      ["1234567", /not a string of digits/],
      ["0000000000", /not a string of digits/],
    ]) {
      const result = parseWith(customerNameSchema, input);

      assert.equal(result.ok, false, JSON.stringify(input));
      assert.equal(result.issues.length, 1, JSON.stringify(input));
      assert.match(result.issues[0].message, expected, JSON.stringify(input));
    }

    // What the digits rule is not: a judgement about names. An initial, a title, a name in any
    // script, and a name that merely contains a digit are all left alone.
    for (const accepted of ["A", "डॉ मेहरा", "Ada L 3rd", "李伟", "O'Brien"]) {
      assert.equal(parseWith(customerNameSchema, accepted).ok, true, accepted);
    }
  });
});

describe("the email address", () => {
  it("is trimmed and lowercased before it is stored", () => {
    assert.deepEqual(
      parseWith(customerEmailSchema, "  Customer@Example.COM  "),
      { ok: true, data: "customer@example.com" },
    );

    // The reason is the index, not tidiness: bookings_customer_email_idx is meant to be a customer
    // history, and three spellings of one address are three customers to an index.
    const folded = parseWith(customerEmailSchema, "ADA@EXAMPLE.com");

    assert.equal(folded.ok, true);
    assert.equal(folded.data, "ada@example.com");
  });

  it("refuses a shape that is not an address", () => {
    for (const input of [
      "",
      "   ",
      "nope",
      "ada@",
      "@example.com",
      "a b@c.com",
    ]) {
      const result = parseWith(customerEmailSchema, input);

      assert.equal(result.ok, false, JSON.stringify(input));
      assert.match(result.issues[0].message, /email address/i, input);
    }
  });
});

describe("the region a bare number is read in", () => {
  it("reads the same ten digits as +91 under one zone and +1 under another", () => {
    // The case the whole rule rests on. If the dialling code were hardcoded, or read from the digits
    // themselves, these two answers could not differ.
    assert.deepEqual(readCustomerPhone("9876543210", INDIA), {
      ok: true,
      value: "+919876543210",
    });
    assert.deepEqual(readCustomerPhone("9876543210", NEW_YORK), {
      ok: true,
      value: "+19876543210",
    });
  });

  it("is keyed by the canonical zone, so a spelling is not a different region", () => {
    assert.equal(canonicalTimezone(INDIA), INDIA_CANONICAL);
    assert.equal(canonicalTimezone(INDIA_CANONICAL), INDIA_CANONICAL);
    assert.equal(canonicalTimezone("US/Eastern"), NEW_YORK);
    assert.equal(canonicalTimezone(NEW_YORK), NEW_YORK);
    assert.equal(canonicalTimezone("Etc/UTC"), NO_REGION);
    assert.equal(canonicalTimezone(NO_REGION), NO_REGION);
    assert.equal(canonicalTimezone("not/a-zone"), undefined);

    // isKnownTimezone in the service layer accepts any zone Intl accepts, including aliases, so a
    // business can be stored under either spelling. A table keyed on the literal string would refuse
    // the bare numbers of that business depending on which one its owner typed.
    assert.deepEqual(
      regionForTimezone(INDIA),
      regionForTimezone(INDIA_CANONICAL),
    );
    assert.deepEqual(
      regionForTimezone("US/Eastern"),
      regionForTimezone(NEW_YORK),
    );
    assert.equal(
      readCustomerPhone("9876543210", INDIA_CANONICAL).value,
      "+919876543210",
    );
    assert.equal(
      readCustomerPhone("9876543210", "US/Eastern").value,
      "+19876543210",
    );
  });

  it("drops a trunk prefix where the region has one, and only there", () => {
    assert.deepEqual(readCustomerPhone("09876543210", INDIA), {
      ok: true,
      value: "+919876543210",
      // 09876543210 and 9876543210 are the same Indian number: the trunk prefix introduces a
      // national number locally and is dropped in E.164.
    });

    // A zone with no trunk prefix strips nothing, which is why the empty prefix is a value in the
    // table and not an absent one: a leading zero in an American number is not a prefix to drop, it is
    // a digit too many.
    const american = readCustomerPhone("09876543210", NEW_YORK);

    assert.equal(american.ok, false);
    assert.match(
      american.message,
      /national number for this business's country/,
    );
  });

  it("removes the punctuation that groups a number and refuses the rest", () => {
    for (const written of [
      "+91 98765 43210",
      "+91-98765-43210",
      "+91 (98765) 43210",
      "+91.98765.43210",
    ]) {
      assert.deepEqual(
        readCustomerPhone(written, INDIA),
        { ok: true, value: "+919876543210" },
        written,
      );
    }

    // A letter or a slash is not formatting, and cleaning it would be guessing at what was meant.
    for (const hostile of ["+91 98765 abc10", "98765/43210", "call me"]) {
      const result = readCustomerPhone(hostile, INDIA);

      assert.equal(result.ok, false, hostile);
      assert.match(
        result.message,
        /only digits|plus followed by the country code/,
      );
    }
  });

  it("refuses a bare number under a zone that implies no country", () => {
    // UTC is a real zone a business can legitimately be set to, and it implies no country at all, so
    // it has no dialling code. So does every zone the table has never heard of: the cost of a missing
    // entry is one extra field, not a number stored wrong.
    for (const timezone of [
      NO_REGION,
      "Etc/UTC",
      NOT_IN_TABLE,
      "Asia/Singapore",
    ]) {
      const result = readCustomerPhone("9876543210", timezone);

      assert.equal(result.ok, false, timezone);
      assert.match(
        result.message,
        /does not say which country a bare number belongs to/,
      );
      assert.equal(regionForTimezone(timezone), undefined, timezone);
    }

    assert.equal(readCustomerPhone("9876543210", "not/a-zone").ok, false);
  });

  it("accepts the international form under every zone, including those", () => {
    // What makes refusing the bare form safe: no customer is blocked, only asked for the one form that
    // cannot be misread. An international number owes nothing to the timezone.
    for (const timezone of [
      INDIA,
      NEW_YORK,
      NO_REGION,
      NOT_IN_TABLE,
      "not/a-zone",
      "",
    ]) {
      assert.deepEqual(
        readCustomerPhone("+447700900123", timezone),
        { ok: true, value: "+447700900123" },
        timezone,
      );
    }
  });

  it("checks the international form as E.164 rather than trusting the plus", () => {
    for (const malformed of [
      "+",
      "+0919876543210", // a trunk prefix read as a country code
      "+911234", // six digits, shorter than E.164 permits
      "+9198765432101234567890", // longer than E.164 allows
      "+91 98765 abc10",
    ]) {
      const result = readCustomerPhone(malformed, INDIA);

      assert.equal(result.ok, false, malformed);
      assert.match(
        result.message,
        /plus followed by the country code|only digits/,
        malformed,
      );
    }

    // The shortest and longest E.164 allows, and the first digit that is not a zero.
    assert.equal(readCustomerPhone("+1234567", INDIA).ok, true);
    assert.equal(readCustomerPhone("+123456789012345", INDIA).ok, true);
    assert.equal(readCustomerPhone("+19876543210", INDIA).ok, true);
  });

  it("refuses a national number of the wrong length rather than reading a country code into it", () => {
    // Eleven digits in America might be a ten-digit number with the country code typed in front. It
    // might also be a digit too many. Guessing would store a number that is right often enough to be
    // trusted and wrong silently when it is not, so the refusal names the form that cannot be misread.
    const result = readCustomerPhone("19876543210", NEW_YORK);

    assert.equal(result.ok, false);
    assert.match(
      result.message,
      /national number for this business's country|\+ and the country code/,
    );

    assert.equal(
      readCustomerPhone("987654321", INDIA).ok,
      false,
      "nine is not ten",
    );
    assert.equal(readCustomerPhone("98765432100", INDIA).ok, false);
    assert.equal(readCustomerPhone("", INDIA).ok, false);
    assert.match(
      readCustomerPhone("   ", INDIA).message,
      /Must be a phone number/,
    );
  });
});

describe("the three details together", () => {
  it("stores all three, normalised, in the shape the columns are written in", () => {
    const result = parseDetails(INDIA, {
      customerName: "  Ada Lovelace  ",
      customerEmail: "  Customer@Example.COM ",
      customerPhone: "9876543210",
    });

    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(result.data, {
      customerName: "Ada Lovelace",
      customerEmail: "customer@example.com",
      customerPhone: "+919876543210",
    });
  });

  it("refuses each field on its own, and names the one that failed", () => {
    for (const [field, value] of [
      ["customerName", "1234567"],
      ["customerEmail", "nope"],
      ["customerPhone", "call me"],
    ]) {
      const result = parseDetails(INDIA, { [field]: value });

      assert.equal(result.ok, false, field);
      assert.equal(issuesFor(result, field).length, 1, field);
      assert.equal(
        result.issues.length,
        1,
        `${field}: only the field that failed is reported`,
      );
    }

    // All three wrong at once is three issues, one per field, which is what a form has to render
    // beside each of them rather than as one sentence at the top.
    const all = parseDetails(INDIA, {
      customerName: "",
      customerEmail: "nope",
      // Not "9876543210": under Asia/Kolkata those ten digits are a valid bare national number and
      // would normalise, leaving two issues where the case is about three.
      customerPhone: "call me",
    });

    assert.equal(all.ok, false);
    assert.deepEqual(all.issues.map((issue) => issue.path).sort(), [
      "customerEmail",
      "customerName",
      "customerPhone",
    ]);
  });

  it("carries the timezone's refusal through to the field a form can render it beside", () => {
    const result = parseDetails(NO_REGION, { customerPhone: "9876543210" });

    assert.equal(result.ok, false);
    assert.equal(result.issues.length, 1);
    assert.equal(result.issues[0].path, "customerPhone");
    assert.match(
      result.issues[0].message,
      /does not say which country a bare number belongs to/,
    );

    // The same digits under a zone the table knows are accepted, so the refusal is about the zone and
    // not about the number.
    assert.equal(parseDetails(INDIA, { customerPhone: "9876543210" }).ok, true);
  });

  it("never puts the value that was typed into an issue", () => {
    // describeIssues prints a path and a code and never a value, so a log is safe by construction. The
    // messages are the other half: they describe the requirement, and a refusal cannot carry a phone
    // number or an address into an error report, a transcript or a proof.
    const typedPhone = "9876543210";
    const typedEmail = "Ada.Lovelace@Example.COM";
    const result = parseDetails(NO_REGION, {
      customerPhone: typedPhone,
      customerEmail: typedEmail,
    });

    assert.equal(result.ok, false);

    for (const issue of result.issues) {
      assert.ok(!issue.message.includes(typedPhone), issue.message);
      assert.ok(!issue.message.includes(typedEmail), issue.message);
      assert.ok(!issue.message.includes("9876543210"), issue.message);
      assert.deepEqual(
        Object.keys(issue).sort(),
        ["code", "message", "path"],
        "an issue carries a path, a code and a message, and no value",
      );
    }
  });
});

describe("the pay request", () => {
  it("is the hold reference, the day, and the three details", () => {
    const timezone = INDIA;
    const holdId = "3f2b8c1e-6d4a-4f5b-9c2e-8a1d0e7f6b5c";
    const serviceId = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
    const result = parseWith(payRequestSchema(timezone), {
      holdId,
      serviceId,
      date: "2027-06-15",
      customerName: "Ada Lovelace",
      customerEmail: "ada@example.com",
      customerPhone: "9876543210",
    });

    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(result.data, {
      holdId,
      serviceId,
      date: "2027-06-15",
      customerName: "Ada Lovelace",
      customerEmail: "ada@example.com",
      customerPhone: "+919876543210",
    });
  });

  it("refuses a form the pay step could not have sent, field by field", () => {
    const good = {
      holdId: "3f2b8c1e-6d4a-4f5b-9c2e-8a1d0e7f6b5c",
      serviceId: "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d",
      date: "2027-06-15",
      customerName: "Ada Lovelace",
      customerEmail: "ada@example.com",
      customerPhone: "+919876543210",
    };

    for (const [field, value] of [
      ["holdId", "not-a-hold"],
      ["serviceId", "not-a-service"],
      ["date", "15/06/2027"],
      ["customerName", "1234567"],
      ["customerEmail", "nope"],
      ["customerPhone", "call me"],
    ]) {
      const result = parseWith(payRequestSchema(INDIA), {
        ...good,
        [field]: value,
      });

      assert.equal(result.ok, false, field);
      assert.equal(issuesFor(result, field).length, 1, field);
    }

    // A missing field is refused too: nothing here is optional, which is the whole point of the three
    // columns bookings_confirmed_has_customer already requires at confirmation.
    for (const field of Object.keys(good)) {
      const without = { ...good };

      delete without[field];

      const result = parseWith(payRequestSchema(INDIA), without);

      assert.equal(result.ok, false, `a form with no ${field} is refused`);
      assert.equal(issuesFor(result, field).length, 1, field);
    }
  });

  it("reads the region from the timezone it was given, not from one it remembered", () => {
    const form = {
      holdId: "3f2b8c1e-6d4a-4f5b-9c2e-8a1d0e7f6b5c",
      serviceId: "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d",
      date: "2027-06-15",
      customerName: "Ada Lovelace",
      customerEmail: "ada@example.com",
      customerPhone: "9876543210",
    };

    const inIndia = parseWith(payRequestSchema(INDIA), form);
    const inNewYork = parseWith(payRequestSchema(NEW_YORK), form);
    const underUtc = parseWith(payRequestSchema(NO_REGION), form);

    assert.equal(inIndia.data.customerPhone, "+919876543210");
    assert.equal(inNewYork.data.customerPhone, "+19876543210");
    assert.equal(underUtc.ok, false);
  });
});

describe("the two maskers", () => {
  it("keep the first character and the domain of an address", () => {
    assert.equal(maskEmail("ada@example.com"), "a…@example.com");
    assert.equal(maskEmail("Ada.Lovelace@Example.COM"), "A…@Example.COM");
    assert.equal(maskEmail("a@b.com"), "a…@b.com");
    assert.equal(maskEmail("@example.com"), "…@example.com");
    assert.equal(maskEmail("no-at-sign"), "…");
    assert.equal(maskEmail(""), "…");
  });

  it("keep the last four digits of a number and nothing else", () => {
    assert.equal(maskPhone("+919876543210"), "…3210");
    assert.equal(maskPhone("+1 (987) 654-3210"), "…3210");
    assert.equal(maskPhone("12345"), "…2345");
    // Four of four is not a mask, so a short value is masked entirely rather than partially.
    assert.equal(maskPhone("1234"), "…");
    assert.equal(maskPhone(""), "…");
  });

  it("hand back no value whole, for any input", () => {
    // Total rather than correct on the samples above: a proof that pastes a masked value is only safe
    // if there is no input for which the masker is the identity.
    const emails = [
      "",
      "a",
      "@",
      "a@",
      "@b",
      "a@b",
      "ada@example.com",
      "Ada.Lovelace+tag@sub.example.co.uk",
      "x".repeat(320),
    ];

    for (const value of emails) {
      assert.notEqual(maskEmail(value), value, JSON.stringify(value));
      assert.ok(maskEmail(value).includes("…"), JSON.stringify(value));
    }

    const phones = [
      "",
      "1",
      "12",
      "123",
      "1234",
      "12345",
      "+919876543210",
      "+123456789012345",
      "not a number",
    ];

    for (const value of phones) {
      assert.notEqual(maskPhone(value), value, JSON.stringify(value));
      assert.ok(maskPhone(value).includes("…"), JSON.stringify(value));
      // And never more than four digits of it.
      assert.ok(maskPhone(value).replace(/\D/g, "").length <= 4, value);
    }

    // A whole stored value never survives either masker, which is the claim the proofs rely on.
    assert.ok(!maskEmail("ada@example.com").includes("ada@example.com"));
    assert.ok(!maskPhone("+919876543210").includes("919876543210"));
  });
});
