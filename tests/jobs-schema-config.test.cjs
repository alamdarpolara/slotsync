"use strict";

const assert = require("node:assert/strict");
const { readdirSync } = require("node:fs");
const { join } = require("node:path");
const { after, before, beforeEach, describe, it } = require("node:test");
const { eq } = require("drizzle-orm");

require("./support/load-typescript.cjs").install();

const {
  HOLD_EXPIRY_SWEEP_INTERVAL_MS,
  HOLD_SWEEP_ADVISORY_LOCK_KEY,
  HOLD_SWEEP_ADVISORY_LOCK_NAMESPACE,
  JOBS_SWEEP_BATCH_LIMIT,
  PAYMENT_RECONCILIATION_SWEEP_INTERVAL_MS,
  REMINDER_DISPATCH_SWEEP_INTERVAL_MS,
  STUCK_CREATED_PAYMENT_AGE_MS,
  UNPROCESSED_WEBHOOK_AGE_MS,
  WEBHOOK_REFUND_SWEEP_INTERVAL_MS,
} = require("@/config/jobs");
