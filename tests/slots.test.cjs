"use strict";

// Slot calculation against a real PostgreSQL database: the grid, which window applies, what blocks a
// slot, daylight saving in both directions, and the two guards for the known schema limitation.

const assert = require("node:assert/strict");
const { after, before, describe, it } = require("node:test");
const { eq, sql } = require("drizzle-orm");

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
