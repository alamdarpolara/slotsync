"use strict";

// The eight explanations, the six refusals and the five hold states, with no database and no harness:
// they are strings, so what can be checked here is that no two of them share words, that a closed date
// is not described as an unoperated weekday, that a time somebody else took is not described as a time
// that was never offered, that a hold which ran out of time is not described as one somebody let go,
// and that none of them promises what these pages cannot do or blames the visitor for anything.

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const {
  copyFor,
  HELD_UNTIL,
  holdCopyFor,
  holdLine,
  noticeCopyFor,
  PAY_FIELDS,
  payNoticeCopyFor,
  paymentReturnCopyFor,
  PAY_STEP,
  PRICE_UNAVAILABLE,
  RELEASE_HOLD,
  unavailableServicesLine,
} = require("@/components/book/state-copy");
const { BOOK_NOTICES, PAY_NOTICES } = require("@/lib/links");
const { HOLD_MINUTES } = require("@/config/booking");

// Every member of ExplainedState, written out. The compiler already refuses a state the table has no
// entry for; this list refuses an entry nothing asks for any more.
const EXPLAINED = [
  "not_configured",
  "no_services",
  "malformed_link",
  "service_degraded",
  "closed_date",
  "day_not_operated",
  "all_slots_past",
  "no_slots_left",
];

// Every member of ExplainedHoldState, written out for the same reason: the compiler refuses a hold
// state the table has no entry for, and this list refuses an entry nothing asks for any more. The sixth
// state a hold address can answer with is `unknown`, which the route's not-found boundary answers
// rather than a sentence here — the case below says so, and says what happens if that changes.
const HELD = ["not_configured", "live", "lapsed", "released", "booked"];

// The states whose sentence has to offer a step the visitor can take where they are standing. The live
// one is not here: its page is the answer, and the steps from it are the card's own — letting go of the
// hold, and choosing another time.
const HELD_WITH_A_WAY_BACK = HELD.filter((state) => state !== "live");

// Words that would claim something for the business, or offer a step this feature cannot take.
const PROMISES =
  /\b(book (?:it|now)|reserve|confirm|guarantee(?:d)?|instant|best|cheapest|free of charge|discount)\b/i;

describe("the sentence each state gets", () => {
  it("answers every state that needs explaining", () => {
    for (const state of EXPLAINED) {
      const copy = copyFor(state);

      assert.ok(copy.title.length > 0, `${state} has no heading`);
      assert.ok(copy.description.length > 0, `${state} has no sentence`);
    }
  });

  it("gives no two states the same words", () => {
    const titles = EXPLAINED.map((state) => copyFor(state).title);
    const descriptions = EXPLAINED.map((state) => copyFor(state).description);

    assert.equal(new Set(titles).size, titles.length, titles.join(" | "));
    assert.equal(
      new Set(descriptions).size,
      descriptions.length,
      descriptions.join(" | "),
    );
  });

  it("tells a date the business closed apart from a weekday it never opens", () => {
    assert.match(copyFor("closed_date").description, /is closed/);
    assert.match(copyFor("day_not_operated").description, /day of the week/);
  });

  it("promises no booking and claims nothing for the business", () => {
    for (const state of EXPLAINED) {
      const copy = copyFor(state);

      assert.ok(!PROMISES.test(copy.title), `${state}: ${copy.title}`);
      assert.ok(
        !PROMISES.test(copy.description),
        `${state}: ${copy.description}`,
      );
    }
  });
});

