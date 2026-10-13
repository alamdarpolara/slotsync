"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const {
  WHATSAPP_GRAPH_API_VERSION,
  WHATSAPP_GRAPH_BASE_URL,
} = require("@/config/reminders");
const { readJson } = require("@/services/payments/transport");
const { ReminderConfigurationError } = require("@/services/reminders/provider");
const {
  createWhatsAppReminderProvider,
} = require("@/services/reminders/whatsapp");

const REMINDER_ID = "99999999-4444-4333-8222-111111111111";
const BOOKING_ID = "66666666-3333-4222-8111-000000000000";

function sampleRequest(overrides = {}) {
  return {
    reminderId: REMINDER_ID,
    bookingId: BOOKING_ID,
    businessName: "Studio\nSouth",
    businessTimezone: "Asia/Kolkata",
    serviceName: "Beard   Trim",
    startsAt: new Date("2027-11-15T09:00:00.000Z"),
    endsAt: new Date("2027-11-15T09:30:00.000Z"),
    customerName: "Rohan\tMehta",
    customerEmail: "rohan@example.com",
    customerPhone: "+919876543210",
    ...overrides,
  };
}

describe("WhatsAppReminderProvider (Meta Graph v26.0)", () => {
  it("imports cleanly without WhatsApp env keys and throws ReminderConfigurationError naming missing keys without echoing tokens", () => {
    assert.throws(
      () =>
        createWhatsAppReminderProvider({
          accessToken: "",
          phoneNumberId: "",
          templateName: "",
          templateLanguage: "",
        }),
      (error) =>
        error instanceof ReminderConfigurationError &&
        error.message.includes("WHATSAPP_ACCESS_TOKEN") &&
        error.message.includes("WHATSAPP_PHONE_NUMBER_ID") &&
        error.message.includes("WHATSAPP_TEMPLATE_NAME") &&
        error.message.includes("WHATSAPP_TEMPLATE_LANGUAGE"),
    );

    const secretToken = "probe_secret_token_never_echo_999";
    assert.throws(
      () =>
        createWhatsAppReminderProvider({
          accessToken: secretToken,
          phoneNumberId: "",
          templateName: "appointment_reminder",
          templateLanguage: "en",
        }),
      (error) =>
        error instanceof ReminderConfigurationError &&
        !error.message.includes(secretToken) &&
