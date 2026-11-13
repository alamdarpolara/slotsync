"use strict";

// Authorization on every action, and an account of what was real: a signed-out caller must reach
// the sign-in redirect, a signed-in stranger must reach the typed denied result, and neither may
// write a row or revalidate a path.

const assert = require("node:assert/strict");
const { after, before, describe, it } = require("node:test");
const { sql } = require("drizzle-orm");

const {
  OWNER_AREA_PATH,
  availabilityActions,
  availabilityQueries,
  availabilityService,
  bookingActions,
  bookingsService,
  catalogueService,
  clearRevalidated,
  close,
  counts,
  db,
  emptyEveryTable,
  env,
  intercepts,
  ownerService,
  resetRateLimits,
  revalidated,
  seedBusiness,
  serviceActions,
  signInAs,
  stubbedSpecifiers,
  validation,
} = require("./support/harness.cjs");
