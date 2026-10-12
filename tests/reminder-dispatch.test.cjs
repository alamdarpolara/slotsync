"use strict";

const assert = require("node:assert/strict");
const { after, before, beforeEach, describe, it } = require("node:test");
const { eq, sql } = require("drizzle-orm");

require("./support/load-typescript.cjs").install();

const {
  REMINDER_CLAIM_LEASE_SECONDS,
  REMINDER_MAX_ATTEMPTS,
} = require("@/config/reminders");
const { confirmPayment } = require("@/services/payments/confirmation");
const {
  dispatchReminder,
  sendDueReminders,
} = require("@/services/reminders/dispatch");
