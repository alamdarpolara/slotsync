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

describe("the line naming a service the picker cannot offer", () => {
  it("says nothing when every service listed can be booked", () => {
    assert.equal(unavailableServicesLine([]), null);
  });

  // One name, a pair, and a list: the comma before "and" appears only where there is something to
  // separate, because the picker writes the sentence the way it would be said.
  it("joins the names the way they would be read aloud", () => {
    assert.equal(
      unavailableServicesLine(["Odd"]),
      "Odd cannot be booked online.",
    );
    assert.equal(
      unavailableServicesLine(["Colour", "Odd"]),
      "Colour and Odd cannot be booked online.",
    );
    assert.equal(
      unavailableServicesLine(["Colour", "Haircut", "Odd"]),
      "Colour, Haircut and Odd cannot be booked online.",
    );
    assert.equal(
      unavailableServicesLine(["a", "b", "c", "d"]),
      "a, b, c and d cannot be booked online.",
    );
  });

  // A price with no exponent to divide by is answered by the formatter with null, so the words live
  // here. They name no number, because the only number available is the stored integer a customer
  // can do nothing with, and they share no sentence with a state the page can explain.
  it("says a price is unavailable without saying what it was stored as", () => {
    assert.equal(PRICE_UNAVAILABLE, "Price unavailable");
    assert.ok(!/\d/.test(PRICE_UNAVAILABLE), PRICE_UNAVAILABLE);
    assert.ok(!/[A-Z]{3}/.test(PRICE_UNAVAILABLE), PRICE_UNAVAILABLE);
    assert.ok(!PROMISES.test(PRICE_UNAVAILABLE), PRICE_UNAVAILABLE);

    const sentences = EXPLAINED.flatMap((state) => [
      copyFor(state).title,
      copyFor(state).description,
    ]);

    assert.ok(
      !sentences.includes(PRICE_UNAVAILABLE),
      "the price line is its own sentence, not a state's",
    );
  });

  // No date would help, so the sentence must not suggest one, and it must not promise the booking
  // this feature cannot make either.
  it("offers no day that would help and promises no booking", () => {
    const line = unavailableServicesLine(["Colour", "Odd"]);

    assert.ok(!PROMISES.test(line), line);
    assert.ok(
      !/another day|other day|later|try again|check back/i.test(line),
      line,
    );
  });
});

describe("the sentence each refusal gets", () => {
  // Taken from the list the URL is built from rather than written out here, unlike EXPLAINED above:
  // the claim is that every refusal a link can carry has words, so the list has to come from the
  // module that decides what a link can carry. A seventh name added there and forgotten here fails.
  // Seven and not six: the limiter's refusal joined the list, and it is a booking notice rather than a
  // payment one because nothing about it is a payment outcome — no provider was asked anything.
  it("answers every refusal the URL can carry", () => {
    assert.equal(BOOK_NOTICES.length, 7, BOOK_NOTICES.join(", "));
    assert.ok(BOOK_NOTICES.includes("too_many_attempts"));

    for (const notice of BOOK_NOTICES) {
      const copy = noticeCopyFor(notice);

      assert.ok(copy.title.length > 0, `${notice} has no heading`);
      assert.ok(copy.description.length > 0, `${notice} has no sentence`);
    }
  });

  // The seventh reason a hold can be refused is about the catalogue rather than the request, so it is
  // logged where it happens and has no copy: a sentence about it would read as a failure the visitor
  // caused and could do nothing about.
  it("has no words for the one refusal a customer is never told about", () => {
    assert.ok(!BOOK_NOTICES.includes("lock_window_too_wide"));
  });

  it("gives no two refusals the same words, except the pair that shares one on purpose", () => {
    // Six refusals and five sentences: slot_not_offered and just_taken are one, and the case below
    // says why. Every other pair has to differ, or a visitor reading one box cannot tell which of the
    // two things happened to them.
    const titles = BOOK_NOTICES.map((notice) => noticeCopyFor(notice).title);

    assert.equal(new Set(titles).size, titles.length - 1, titles.join(" | "));

    const withoutThePair = BOOK_NOTICES.filter(
      (notice) => notice !== "slot_not_offered" && notice !== "just_taken",
    );

    for (const a of withoutThePair) {
      for (const b of withoutThePair) {
        if (a >= b) {
          continue;
        }

        assert.notEqual(
          noticeCopyFor(a).title,
          noticeCopyFor(b).title,
          `${a}/${b}`,
        );
        assert.notEqual(
          noticeCopyFor(a).description,
          noticeCopyFor(b).description,
          `${a}/${b}`,
        );
      }
    }
  });

  it("shares no words with the eight explanations either", () => {
    // Both panels can be on the page at once — a refusal above a day that has nothing left — so two
    // headings reading the same would leave a visitor with one sentence and two boxes.
    const explained = EXPLAINED.flatMap((state) => [
      copyFor(state).title,
      copyFor(state).description,
    ]);
    const refusals = BOOK_NOTICES.flatMap((notice) => [
      noticeCopyFor(notice).title,
      noticeCopyFor(notice).description,
    ]);

    assert.deepEqual(
      refusals.filter((sentence) => explained.includes(sentence)),
      [],
    );
  });

  it("gives a time just taken and a time never offered the same true sentence", () => {
    const taken = noticeCopyFor("just_taken");
    const notOffered = noticeCopyFor("slot_not_offered");

    assert.deepEqual(taken, notOffered);

    // just_taken fires two ways: the day answered fully_booked, or the exclusion constraint said a row
    // got there first. Only the second happened a moment ago, so a sentence naming another visitor
    // would be false in the first — the day can have been full for a week. What is left is the one
    // claim true of both, and of a time that was never on offer either.
    assert.ok(
      !/somebody|someone|another visitor|just now|moment before|too late/i.test(
        taken.description,
      ),
      taken.description,
    );
    assert.match(taken.description, /cannot be held/);
    assert.match(taken.title, /not available/i);
  });

  it("promises no booking, and blames the visitor for nothing", () => {
    for (const notice of BOOK_NOTICES) {
      const copy = noticeCopyFor(notice);

      for (const sentence of [copy.title, copy.description]) {
        assert.ok(!PROMISES.test(sentence), `${notice}: ${sentence}`);
        // The visitor typed nothing and broke nothing: the worst case is a link that went stale
        // between two tabs, which is a fact about the moment rather than a fault of theirs.
        assert.ok(
          !/\b(invalid|illegal|malformed|error|incorrect|wrong|bad|failed|failure)\b/i.test(
            sentence,
          ),
          `${notice}: ${sentence}`,
        );
      }
    }
  });

  it("names no day and no time, which the navigator above it already shows", () => {
    for (const notice of BOOK_NOTICES) {
      const copy = noticeCopyFor(notice);

      for (const sentence of [copy.title, copy.description]) {
        assert.ok(!/\d/.test(sentence), `${notice}: ${sentence}`);
        assert.ok(
          !/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(
            sentence,
          ),
          `${notice}: ${sentence}`,
        );
      }
    }
  });

  it("offers a way back that exists on the page it is rendered on", () => {
    // Every refusal is rendered above a picker, and six of the eight explanations are too, so "choose
    // a service" or "choose a time" is a step the visitor can take where they are standing. The
    // seventh refusal is the limiter's and its step is a different kind: there is nothing to choose
    // again yet, because nothing was wrong with the time, so the step is to come back — which is still
    // a step rather than a description of the refusal, and is why the pattern grew rather than the case
    // being exempted from it.
    for (const notice of BOOK_NOTICES) {
      assert.match(
        noticeCopyFor(notice).description,
        /choose|check back|try another|try again|come back/i,
        notice,
      );
    }
  });
});

describe("the line above the times", () => {
  it("says how long a chosen time is held for, in the config's own number", () => {
    const line = holdLine();

    assert.match(line, new RegExp(`\\b${HOLD_MINUTES} minutes\\b`), line);
    // Derived rather than written out: a sentence with a number in it that the config no longer
    // agrees with is a promise the hold does not keep.
    assert.equal(holdLine(25), holdLine().replace(`${HOLD_MINUTES}`, "25"));
  });

  it("says a hold is not a booking, and promises no booking", () => {
    const line = holdLine();

    assert.match(line, /not a booking/i, line);
    assert.ok(!PROMISES.test(line), line);
    // The line is rendered on the picker, where a hold is the last thing anybody can do — so the one
    // claim it may make about booking is that it happens somewhere this page is not, and that claim is
    // checked rather than left to chance because the earlier version of this sentence said the opposite
    // and stayed saying it for one prompt after the hold page grew a pay step.
    assert.match(line, /where one is made/i, line);
    assert.ok(
      !/\bcannot take (?:a booking|one)\b/i.test(line),
      `${line} still says a booking cannot be taken anywhere`,
    );
  });

  it("is not one of the sentences the eight states or the six refusals already have", () => {
    const sentences = [
      ...EXPLAINED.flatMap((state) => [
        copyFor(state).title,
        copyFor(state).description,
      ]),
      ...BOOK_NOTICES.flatMap((notice) => [
        noticeCopyFor(notice).title,
        noticeCopyFor(notice).description,
      ]),
    ];

    assert.ok(!sentences.includes(holdLine()));
  });
});

describe("the sentence each hold state gets", () => {
  it("answers every state a hold can be in that the page renders", () => {
    assert.equal(HELD.length, 5, HELD.join(", "));

    for (const state of HELD) {
      const copy = holdCopyFor(state);

      assert.ok(copy.title.length > 0, `${state} has no heading`);
      assert.ok(copy.description.length > 0, `${state} has no sentence`);
    }
  });

  // The sixth answer is the route's own not-found boundary, so it has no words here — and no default
  // clause to fall back on either, which is what makes the switch total over the five rather than
  // merely able to answer anything.
  it("has no words for the state the route answers, and no default to invent any", () => {
    assert.equal(holdCopyFor("unknown"), undefined);
  });

  it("gives no two hold states the same words", () => {
    const titles = HELD.map((state) => holdCopyFor(state).title);
    const descriptions = HELD.map((state) => holdCopyFor(state).description);

    assert.equal(new Set(titles).size, titles.length, titles.join(" | "));
    assert.equal(
      new Set(descriptions).size,
      descriptions.length,
      descriptions.join(" | "),
    );
  });

  // Three of the five are the same hold at three different moments, so what distinguishes them is the
  // only thing worth checking: that a visitor reading one cannot mistake it for another.
  it("tells a hold that ran out of time apart from one somebody let go", () => {
    const lapsed = holdCopyFor("lapsed");
    const released = holdCopyFor("released");

    assert.notEqual(lapsed.title, released.title);
    assert.notEqual(lapsed.description, released.description);
    assert.match(lapsed.title, /ended/i);
    assert.match(released.title, /let go/i);
  });

  it("tells an ended hold apart from a time that became a booking", () => {
    const lapsed = holdCopyFor("lapsed");
    const booked = holdCopyFor("booked");

    assert.notEqual(booked.title, lapsed.title);
    assert.notEqual(booked.description, lapsed.description);
    assert.match(booked.description, /become a booking/i);
  });

  // A hold that has ended is not a promise broken, so the sentence must not claim the time is still
  // free either: it went back on the list, and by the moment the page is read anybody may have it. What
  // is banned is the affirmative claim; the negation is exactly what these three have to say, so it is
  // asked for below rather than left to chance.
  it("claims no free time for a hold that has ended", () => {
    for (const state of ["lapsed", "released", "booked"]) {
      const copy = holdCopyFor(state);

      for (const sentence of [copy.title, copy.description]) {
        assert.ok(
          !/\b(still free|is free|free again|waiting for you|still being (?:kept|held))\b/i.test(
            sentence,
          ),
          `${state}: ${sentence}`,
        );
      }

      assert.match(
        copy.description,
        /\b(?:no longer being kept|not being held) for you\b/i,
        `${state} never says the time is not the visitor's any more`,
      );
    }

    // And the one thing that changed without the page being able to see it: the time went back on the
    // list, so somebody may already have chosen it. A sentence that promised otherwise would be a claim
    // about a moment this read did not look at.
    assert.match(holdCopyFor("lapsed").description, /may already/i);
  });

  it("shares no words with the eight explanations, the six refusals or the line above the times", () => {
    // Different routes, so the two panels are never on one page — but one sentence kept in two tables
    // is one sentence that can only drift, and a visitor who reads both pages should not have to work
    // out which of two near-identical headings is the one about them.
    const elsewhere = [
      ...EXPLAINED.flatMap((state) => [
        copyFor(state).title,
        copyFor(state).description,
      ]),
      ...BOOK_NOTICES.flatMap((notice) => [
        noticeCopyFor(notice).title,
        noticeCopyFor(notice).description,
      ]),
      holdLine(),
      PRICE_UNAVAILABLE,
    ];
    const held = HELD.flatMap((state) => [
      holdCopyFor(state).title,
      holdCopyFor(state).description,
    ]);

    assert.deepEqual(
      held.filter((sentence) => elsewhere.includes(sentence)),
      [],
    );
  });

  it("promises no booking, and blames the visitor for nothing", () => {
    for (const state of HELD) {
      const copy = holdCopyFor(state);

      for (const sentence of [copy.title, copy.description]) {
        assert.ok(!PROMISES.test(sentence), `${state}: ${sentence}`);
        // A hold that ended is ten minutes having gone by, not a mistake anybody made.
        assert.ok(
          !/\b(invalid|illegal|malformed|error|incorrect|wrong|bad|failed|failure|expired|cancelled)\b/i.test(
            sentence,
          ),
          `${state}: ${sentence}`,
        );
      }
    }
  });

  it("names no day and no time, which the card below the heading already shows", () => {
    for (const state of HELD) {
      const copy = holdCopyFor(state);

      for (const sentence of [copy.title, copy.description]) {
        assert.ok(!/\d/.test(sentence), `${state}: ${sentence}`);
        assert.ok(
          !/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(
            sentence,
          ),
          `${state}: ${sentence}`,
        );
      }
    }
  });

  it("offers a way back that exists on the page it is rendered on", () => {
    // Every one of these is rendered above a card whose footer links to the day the hold came from, so
    // "choose" is a step the visitor can take where they are standing. The same pattern as the booking
    // refusals use, so one list of what counts as a step cannot drift from the other.
    for (const state of HELD_WITH_A_WAY_BACK) {
      assert.match(
        holdCopyFor(state).description,
        /choose|check back|try another|try again|come back/i,
        state,
      );
    }
  });
});

describe("the words around the one clock a hold page shows", () => {
  it("says the time is being kept for the visitor, and nothing else", () => {
    assert.match(HELD_UNTIL.before, /held for you until/i);
    assert.equal(HELD_UNTIL.between, "on");
    assert.equal(HELD_UNTIL.after, ".");
  });

  // The date is part of the sentence every time, not only when it differs from the slot's: a hold runs
  // ten minutes from the request, so it usually ends on a different day than the time it is holding,
  // and a clock on its own beside a row naming tomorrow morning is the ambiguity the page exists to
  // remove. What asks for the date is the card, so the words have to be here for it to use.
  it("has a piece for the date the clock falls on", () => {
    assert.equal(
      Object.keys(HELD_UNTIL).length,
      3,
      Object.keys(HELD_UNTIL).join(", "),
    );
    assert.equal(
      `${HELD_UNTIL.before} 23:38 ${HELD_UNTIL.between} Tuesday, November 24, 2026${HELD_UNTIL.after}`,
      "Held for you until 23:38 on Tuesday, November 24, 2026.",
    );
  });

  // The number in that sentence is the formatter's, arrived at from the stored instant and the
  // business timezone. A digit written into either half would be a second clock on the page, and the
  // two could disagree.
  it("carries no number of its own", () => {
    for (const piece of Object.values(HELD_UNTIL)) {
      assert.ok(!/\d/.test(piece), piece);
      assert.ok(!PROMISES.test(piece), piece);
      assert.ok(
        !/\b(invalid|illegal|malformed|error|incorrect|wrong|bad|failed|failure)\b/i.test(
          piece,
        ),
        piece,
      );
      // And no weekday, which is the formatter's to write from the stored date.
      assert.ok(
        !/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(
          piece,
        ),
        piece,
      );
    }
  });

  it("is not one of the sentences the tables already hold", () => {
    const sentences = [
      ...EXPLAINED.flatMap((state) => [
        copyFor(state).title,
        copyFor(state).description,
      ]),
      ...BOOK_NOTICES.flatMap((notice) => [
        noticeCopyFor(notice).title,
        noticeCopyFor(notice).description,
      ]),
      ...HELD.flatMap((state) => [
        holdCopyFor(state).title,
        holdCopyFor(state).description,
      ]),
    ];

    assert.ok(!sentences.includes(HELD_UNTIL.before));
    assert.notEqual(HELD_UNTIL.before, holdLine());
  });
});

describe("the words on the one control a hold page has", () => {
  // "Let go" rather than "cancel", because cancelling reads as undoing a booking and a hold is not one:
  // the sentence above the times says so, and the sentence the visitor arrives at afterwards says it
  // again. A control and its consequence use one verb, so they cannot sound like two things happened.
  it("names letting go, and not cancelling", () => {
    assert.equal(RELEASE_HOLD, "Let go of this hold");
    assert.ok(!/cancel/i.test(RELEASE_HOLD));
    assert.match(holdCopyFor("released").title, /let go/i);
  });

  // The card also offers a way back to the picker, so a bare verb would have nothing to hold on to and
  // two buttons would be reading as one choice between them.
  it("names the thing it acts on", () => {
    assert.match(RELEASE_HOLD, /this hold/i);
  });

  // The same three refusals the clock's sentence is held to: no number that could disagree with the
  // config, no promise this feature cannot keep, and no weekday that belongs to a formatter.
  it("carries no number, no promise and no weekday", () => {
    assert.ok(!/\d/.test(RELEASE_HOLD), RELEASE_HOLD);
    assert.ok(!PROMISES.test(RELEASE_HOLD), RELEASE_HOLD);
    assert.ok(
      !/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(
        RELEASE_HOLD,
      ),
      RELEASE_HOLD,
    );
    assert.ok(
      !/\b(invalid|illegal|malformed|error|incorrect|wrong|bad|failed|failure)\b/i.test(
        RELEASE_HOLD,
      ),
      RELEASE_HOLD,
    );
  });

  // An instruction rather than an explanation, so it belongs to none of the tables: a title reused here
  // would put the same words on a button and on the page that button leads to.
  it("is not one of the sentences the tables already hold", () => {
    const sentences = [
      ...EXPLAINED.flatMap((state) => [
        copyFor(state).title,
        copyFor(state).description,
      ]),
      ...HELD.flatMap((state) => [
        holdCopyFor(state).title,
        holdCopyFor(state).description,
      ]),
      holdLine(),
      HELD_UNTIL.before,
    ];

    assert.ok(!sentences.includes(RELEASE_HOLD));
  });
});

describe("the sentence each payment refusal gets", () => {
  // Taken from the list a hold address is built from rather than written out here, for the reason the
  // booking refusals are: the claim is that every word a link can carry has a sentence waiting for it,
  // so the list has to come from the module that decides what a link can carry. A seventh name added
  // there and forgotten here fails, and so does a sentence left behind for a name removed.
  it("answers every refusal a payment can be answered with", () => {
    assert.equal(PAY_NOTICES.length, 6, PAY_NOTICES.join(", "));

    for (const notice of PAY_NOTICES) {
      const copy = payNoticeCopyFor(notice);

      assert.ok(copy.title.length > 0, `${notice} has no heading`);
      assert.ok(copy.description.length > 0, `${notice} has no sentence`);
    }
  });

  // Three of the nine refusals the order action can answer with are about the hold rather than the
  // payment, and the hold page renders those from the row it already read. So they have no word in a
  // link and no sentence here — and no default clause to fall back on either, which is what makes the
  // switch total over the six rather than merely able to answer anything.
  it("has no words for the three refusals that are about the hold", () => {
    for (const aboutTheHold of [
      "hold_not_found",
      "hold_ended",
      "price_unavailable",
    ]) {
      assert.ok(
        !PAY_NOTICES.includes(aboutTheHold),
        `${aboutTheHold} travels in a link`,
      );
      assert.equal(payNoticeCopyFor(aboutTheHold), undefined);
    }
  });

  it("gives no two of them the same words", () => {
    const titles = PAY_NOTICES.map((notice) => payNoticeCopyFor(notice).title);
    const descriptions = PAY_NOTICES.map(
      (notice) => payNoticeCopyFor(notice).description,
    );

    assert.equal(new Set(titles).size, titles.length, titles.join(" | "));
    assert.equal(
      new Set(descriptions).size,
      descriptions.length,
      descriptions.join(" | "),
    );
  });

  it("shares no words with the booking refusals, the explanations or the hold states", () => {
    // Different pages, so the panels are never on one screen — but one sentence kept in two tables is
    // one sentence that can only drift, and a visitor who reads both pages should not have to work out
    // which of two identical headings is about them.
    const elsewhere = [
      ...EXPLAINED.flatMap((state) => [
        copyFor(state).title,
        copyFor(state).description,
      ]),
      ...BOOK_NOTICES.flatMap((notice) => [
        noticeCopyFor(notice).title,
        noticeCopyFor(notice).description,
      ]),
      ...HELD.flatMap((state) => [
        holdCopyFor(state).title,
        holdCopyFor(state).description,
      ]),
    ];
    const payments = PAY_NOTICES.flatMap((notice) => [
      payNoticeCopyFor(notice).title,
      payNoticeCopyFor(notice).description,
    ]);

    assert.deepEqual(
      payments.filter((sentence) => elsewhere.includes(sentence)),
      [],
    );
  });

  it("promises no booking, blames the visitor for nothing, and names no provider", () => {
    for (const notice of PAY_NOTICES) {
      const copy = payNoticeCopyFor(notice);

      for (const sentence of [copy.title, copy.description]) {
        assert.ok(!PROMISES.test(sentence), `${notice}: ${sentence}`);
        assert.ok(
          !/\b(invalid|illegal|malformed|error|incorrect|wrong|bad|failed|failure)\b/i.test(
            sentence,
          ),
          `${notice}: ${sentence}`,
        );
        // Which provider a currency routes to is this repository's business. Naming one would tell a
        // customer that a business they chose pays through a company they did not, and would outlive
        // the routing rule that decided it.
        assert.ok(
          !/\b(razorpay|stripe)\b/i.test(sentence),
          `${notice}: ${sentence}`,
        );
      }
    }
  });

  // Four of the six are answers this server cannot see the far side of: a request that timed out, a
  // service that could not be reached, a reply that could not be read, one already seen. What is known
  // is that no checkout was ever put in front of the customer, and that is the only claim these
  // sentences make about money — none of them says a charge did or did not happen.
  it("claims nothing about money that a refusal cannot know", () => {
    for (const notice of PAY_NOTICES) {
      const copy = payNoticeCopyFor(notice);

      for (const sentence of [copy.title, copy.description]) {
        assert.ok(
          !/\b(charged?|charging|refund\w*|debited?|deducted?|money|cash)\b/i.test(
            sentence,
          ),
          `${notice}: ${sentence}`,
        );
      }
    }
  });

  it("carries no number and no weekday", () => {
    for (const notice of PAY_NOTICES) {
      const copy = payNoticeCopyFor(notice);

      for (const sentence of [copy.title, copy.description]) {
        assert.ok(!/\d/.test(sentence), `${notice}: ${sentence}`);
        assert.ok(
          !/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(
            sentence,
          ),
          `${notice}: ${sentence}`,
        );
      }
    }
  });

  it("offers a step the visitor can take where they are standing", () => {
    // The form is on the same page as every one of these, so "try again" is a step rather than advice —
    // except for the refusal no amount of trying can fix, where the step is the business.
    for (const notice of PAY_NOTICES) {
      assert.match(
        payNoticeCopyFor(notice).description,
        /try again|get in touch/i,
        notice,
      );
    }

    assert.match(
      payNoticeCopyFor("not_configured").description,
      /get in touch/i,
      "a deployment with no credentials is not fixed by clicking again",
    );
  });
});

describe("the pay step's own words", () => {
  it("names the step rather than the money, and promises nothing", () => {
    for (const sentence of [
      PAY_STEP.heading,
      PAY_STEP.description,
      PAY_STEP.submit,
    ]) {
      assert.ok(!PROMISES.test(sentence), sentence);
      assert.ok(!/\d/.test(sentence), sentence);
      assert.ok(
        !/\b(razorpay|stripe)\b/i.test(sentence),
        `${sentence} names a provider`,
      );
    }

    // The one claim this step can make about money, and the reason it is made once here rather than six
    // times in the refusals: no charge happens in a form that only collects three details.
    assert.match(PAY_STEP.description, /nothing is charged/i);
    assert.match(PAY_STEP.submit, /payment/i);
  });

  it("is not one of the sentences the tables already hold", () => {
    const sentences = [
      ...EXPLAINED.flatMap((state) => [
        copyFor(state).title,
        copyFor(state).description,
      ]),
      ...HELD.flatMap((state) => [
        holdCopyFor(state).title,
        holdCopyFor(state).description,
      ]),
      ...BOOK_NOTICES.flatMap((notice) => [
        noticeCopyFor(notice).title,
        noticeCopyFor(notice).description,
      ]),
      ...PAY_NOTICES.flatMap((notice) => [
        payNoticeCopyFor(notice).title,
        payNoticeCopyFor(notice).description,
      ]),
      holdLine(),
      RELEASE_HOLD,
    ];

    for (const own of [
      PAY_STEP.heading,
      PAY_STEP.description,
      PAY_STEP.submit,
    ]) {
      assert.ok(!sentences.includes(own), own);
    }
  });

  // Three fields, each with the four things a field needs from a table rather than from the markup that
  // renders it: the name the action reads, the label a person reads, the type that decides which
  // keyboard a phone opens, and the autocomplete that decides whether a browser can fill it in.
  it("gives each of the three fields a name, a label, a type and an autocomplete", () => {
    assert.deepEqual(
      PAY_FIELDS.map((field) => field.name),
      ["customerName", "customerEmail", "customerPhone"],
    );

    const labels = PAY_FIELDS.map((field) => field.label);

    assert.equal(new Set(labels).size, labels.length, labels.join(" | "));

    for (const field of PAY_FIELDS) {
      assert.ok(field.label.length > 0, `${field.name} has no label`);
      assert.ok(
        ["text", "email", "tel"].includes(field.type),
        `${field.name}: ${field.type}`,
      );
      assert.ok(
        field.autoComplete.length > 0,
        `${field.name} asks a browser for nothing`,
      );
      // A label is not a placeholder, and no field is named by its own name: "customerEmail" is a column
      // and "Email address" is what a person reads.
      assert.ok(!field.label.includes(field.name), field.label);
    }
  });
});

describe("the sentence each payment return state gets", () => {
  const RETURN_STATES = [
    "confirmed",
    "confirming",
    "refunded",
    "refund_required",
    "unpaid",
  ];

  it("gives distinct honest words to all five states and distinguishes refunded from refund_required", () => {
    const titles = RETURN_STATES.map(
      (state) => paymentReturnCopyFor(state).title,
    );
    const descriptions = RETURN_STATES.map(
      (state) => paymentReturnCopyFor(state).description,
    );

    assert.equal(new Set(titles).size, RETURN_STATES.length);
    assert.equal(new Set(descriptions).size, RETURN_STATES.length);

    assert.equal(
      paymentReturnCopyFor("refunded").title,
      "Your payment has been refunded",
    );
    assert.equal(
      paymentReturnCopyFor("refund_required").title,
      "Your payment will be refunded",
    );

    for (const state of RETURN_STATES) {
      const copy = paymentReturnCopyFor(state);

      assert.ok(copy.title.length > 0, state);
      assert.ok(copy.description.length > 0, state);
      assert.equal(copy.title.includes("confirmed"), state === "confirmed");
      assert.ok(!/\d/.test(copy.title), copy.title);
      assert.ok(!/\d/.test(copy.description), copy.description);
      assert.ok(
        !/\b(razorpay|stripe)\b/i.test(`${copy.title} ${copy.description}`),
        state,
      );
    }
  });
});
