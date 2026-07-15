"use strict";

// The availability rules against a real PostgreSQL database: overlapping blocks, closed dates, the
// constraints underneath both, and weekly hours across a daylight saving transition.

const assert = require("node:assert/strict");
const { after, before, describe, it } = require("node:test");
const { sql } = require("drizzle-orm");

const {
  availabilityActions,
  availabilityQueries,
  close,
  counts,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
  time,
} = require("./support/harness.cjs");
