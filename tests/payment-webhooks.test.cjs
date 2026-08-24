"use strict";

// Exercise the public route handlers with the provider modules' own signed wire fixtures. The helpers
// assign fake credentials before the harness resolves env; no request uses the network.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { after, beforeEach, describe, it } = require("node:test");
const { eq } = require("drizzle-orm");

require("./support/load-typescript.cjs").install();
const razorpay = require("./support/razorpay-provider.cjs");
const stripe = require("./support/stripe-provider.cjs");
const {
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");
