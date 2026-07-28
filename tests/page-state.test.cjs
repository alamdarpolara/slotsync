"use strict";

// The page's one decision, with no database, no harness and no DOM: the function is pure, so every
// state it can name is reachable from a plain object and nothing else.

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const { decidePageState } = require("@/services/booking");

// A business that is set up, has something to offer, and was reached by a link that parses.
const facts = (overrides = {}) => ({
  configured: true,
  serviceCount: 3,
  link: "usable",
  selected: { state: "none" },
  ...overrides,
});

// A day the selected service can be shown for, which is the only kind that carries a reason.
const offered = (day) => ({ state: "offered", day });

describe("the nine states a visitor can be told about", () => {
  it("names a business that has not been set up", () => {
    assert.equal(
      decidePageState(facts({ configured: false })),
      "not_configured",
    );
  });

  it("names a catalogue with nothing in it", () => {
    assert.equal(decidePageState(facts({ serviceCount: 0 })), "no_services");
  });

  it("names a link that cannot be honoured", () => {
    assert.equal(
      decidePageState(facts({ link: "hostile_input" })),
      "malformed_link",
    );
  });

  it("names a service the page does not offer", () => {
    assert.equal(
      decidePageState(facts({ selected: { state: "missing" } })),
      "service_not_found",
    );
  });

  it("names a service whose stored row cannot produce a grid", () => {
    assert.equal(
      decidePageState(facts({ selected: { state: "degraded" } })),
      "service_degraded",
    );
  });

  it("names a date the owner closed", () => {
    assert.equal(
      decidePageState(facts({ selected: offered("closed_date") })),
      "closed_date",
    );
  });

  it("names a day the business does not operate", () => {
    assert.equal(
      decidePageState(facts({ selected: offered("no_hours") })),
      "day_not_operated",
    );
  });

  it("names a day whose slots have all gone by", () => {
    assert.equal(
      decidePageState(facts({ selected: offered("all_past") })),
      "all_slots_past",
    );
  });

  it("names a day that is fully booked", () => {
    assert.equal(
      decidePageState(facts({ selected: offered("fully_booked") })),
      "no_slots_left",
    );
  });
});

describe("the two states that are the page working", () => {
  it("shows the picker when the link named no service", () => {
    assert.equal(decidePageState(facts()), "picker");
  });

  it("shows the grid when a slot is left", () => {
    assert.equal(decidePageState(facts({ selected: offered(null) })), "slots");
  });
});

describe("the order the funnel runs in", () => {
  it("answers for the business before it comments on anything else", () => {
    const unconfigured = {
      configured: false,
      serviceCount: 0,
      link: "hostile_input",
    };

    for (const selected of [
      { state: "none" },
      { state: "missing" },
      { state: "degraded" },
      { state: "offered", day: "closed_date" },
      { state: "offered", day: null },
    ]) {
      assert.equal(
        decidePageState({ ...unconfigured, selected }),
        "not_configured",
        JSON.stringify(selected),
      );
    }
  });

  it("answers for an empty catalogue before it comments on the link", () => {
    assert.equal(
      decidePageState(facts({ serviceCount: 0, link: "hostile_input" })),
      "no_services",
    );
    assert.equal(
      decidePageState(
        facts({ serviceCount: 0, selected: { state: "missing" } }),
      ),
      "no_services",
    );
  });

  it("answers for the link before it looks at the service or the day", () => {
    assert.equal(
      decidePageState(
        facts({ link: "hostile_input", selected: offered("closed_date") }),
      ),
      "malformed_link",
    );
  });
});

describe("a decision, not a conversation", () => {
  it("changes nothing it is given and answers the same when asked twice", () => {
    const input = Object.freeze(facts({ selected: offered("all_past") }));

    assert.equal(decidePageState(input), "all_slots_past");
    assert.equal(decidePageState(input), "all_slots_past");
    assert.equal(
      input.serviceCount,
      3,
      "the facts are as they were handed over",
    );
  });
});
