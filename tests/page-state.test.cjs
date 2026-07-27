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
