"use strict";

// Bounded owner bookings list and single-booking detail reads:
//   - business-timezone date-range defaults (today..+14d inclusive) and DST boundaries;
//   - newest-first ordering (starts_at DESC, id DESC), page size 50, and total match count;
//   - status filter, lazy hold expiry before read, and GET empty-string normalization;
//   - strict PII boundary (customerName only on list rows; full customer details on detail only;
//     unknown/PII URL parameters rejected; zero PII logged).

const assert = require("node:assert/strict");
const { after, beforeEach, describe, it } = require("node:test");

const {
  addBooking,
  addService,
  bookingsService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
  validation,
} = require("./support/harness.cjs");
