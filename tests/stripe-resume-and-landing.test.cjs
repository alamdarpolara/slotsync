"use strict";

const assert = require("node:assert/strict");
const { after, before, beforeEach, describe, it } = require("node:test");

// Load render-markup first so request-scope installs AsyncLocalStorage baseline first.
const { renderedMarkup, tagsOf } = require("./support/render-markup.cjs");

require("./support/load-typescript.cjs").install();

// Sets deterministic fake Stripe test env variables without touching network.
require("./support/stripe-provider.cjs");

const {
  addBooking,
  addService,
  close,
  db,
  emptyEveryTable,
  resetRateLimits,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");
