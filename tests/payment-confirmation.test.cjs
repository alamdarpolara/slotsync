"use strict";

// Confirmation is a transaction with a visible lock order: the idempotency row, the payment row,
// then the booking row. These cases check the committed ledger, not just the service's return value.

const assert = require("node:assert/strict");
const { after, beforeEach, describe, it } = require("node:test");
const { eq, sql } = require("drizzle-orm");

require("./support/load-typescript.cjs").install();
const {
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");
