"use strict";

const assert = require("node:assert/strict");
const { after, before, beforeEach, describe, it } = require("node:test");
const { eq, sql } = require("drizzle-orm");

require("./support/load-typescript.cjs").install();

// Required before harness so env memoisation sees synthetic Razorpay credentials for refund sweeps.
const { createRazorpayScript } = require("./support/razorpay-provider.cjs");

const {
  STUCK_CREATED_PAYMENT_AGE_MS,
  UNPROCESSED_WEBHOOK_AGE_MS,
} = require("@/config/jobs");
const {
  sweepStuckCreatedPayments,
  sweepWebhookRetries,
} = require("@/services/payments/reconciliation");
