"use strict";

// The bookings row as the database enforces it, rather than as one insert path happens to fill it.
// A hold has no customer yet, so the three contact columns are nullable and the guarantee they used
// to carry as NOT NULL moved to the moment it can be met: bookings_confirmed_has_customer refuses a
// confirmed row that lacks any of them. Every case here writes raw SQL, because the point of a
// constraint is that it still holds when the application above it forgets.

const assert = require("node:assert/strict");
const { after, before, describe, it } = require("node:test");

const { sql } = require("drizzle-orm");

const {
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");
