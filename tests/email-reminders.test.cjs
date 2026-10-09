"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const { RESEND_API_URL } = require("@/config/reminders");
const { readJson } = require("@/services/payments/transport");
const { ReminderConfigurationError } = require("@/services/reminders/provider");
const { createResendEmailProvider } = require("@/services/reminders/resend");

const REMINDER_ID = "88888888-4444-4333-8222-111111111111";
const BOOKING_ID = "77777777-3333-4222-8111-000000000000";

function sampleRequest(overrides = {}) {
  return {
    reminderId: REMINDER_ID,
    bookingId: BOOKING_ID,
    businessName: "Studio <North & Co>",
    businessTimezone: "Asia/Kolkata",
    serviceName: "Cut & Style",
    // 2027-11-15T09:00:00Z = 2:30 PM IST on Mon, Nov 15, 2027
    startsAt: new Date("2027-11-15T09:00:00.000Z"),
    endsAt: new Date("2027-11-15T09:45:00.000Z"),
    customerName: 'Aarav "AJ" <Patel>',
    customerEmail: "aarav@example.com",
    customerPhone: "+919812345678",
    ...overrides,
  };
}
