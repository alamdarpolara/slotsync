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

