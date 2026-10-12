"use strict";

const assert = require("node:assert/strict");
const { after, before, beforeEach, describe, it } = require("node:test");
const { eq } = require("drizzle-orm");

require("./support/load-typescript.cjs").install();

const {
  REMINDER_LEAD_MINUTES,
  REMINDER_MIN_LEAD_MINUTES,
} = require("@/config/reminders");
const { computeReminderScheduledAt } = require("@/db/queries/reminders");
const { cancelConfirmedBooking } = require("@/services/bookings");
const {
  confirmPayment,
  reconcileRefundWebhook,
} = require("@/services/payments/confirmation");
