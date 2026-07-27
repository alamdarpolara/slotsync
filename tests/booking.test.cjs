"use strict";

// The page's one read, against a real database: what it offers, what it decides, how many times it
// touches the clock and the settings row, and what it does with a stored row it cannot make a grid
// from. Nothing here renders anything; the markup is a later prompt.

const assert = require("node:assert/strict");
const { after, before, describe, it } = require("node:test");
const { eq, inArray } = require("drizzle-orm");

const {
  addBooking,
  addService,
  close,
  counts,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
  time,
} = require("./support/harness.cjs");
