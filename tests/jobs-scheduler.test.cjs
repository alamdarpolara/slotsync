"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { join } = require("node:path");
const { after, before, beforeEach, describe, it } = require("node:test");
const { eq, sql } = require("drizzle-orm");

require("./support/load-typescript.cjs").install();

// Required before harness so env memoisation sees synthetic Razorpay credentials.
const { createRazorpayScript } = require("./support/razorpay-provider.cjs");

const {
  HOLD_SWEEP_ADVISORY_LOCK_KEY,
  HOLD_SWEEP_ADVISORY_LOCK_NAMESPACE,
  STUCK_CREATED_PAYMENT_AGE_MS,
  UNPROCESSED_WEBHOOK_AGE_MS,
} = require("@/config/jobs");
