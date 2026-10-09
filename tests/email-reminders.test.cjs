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

describe("ResendEmailProvider", () => {
  it("imports cleanly without Resend env keys and throws ReminderConfigurationError only when constructed without credentials", () => {
    assert.throws(
      () => createResendEmailProvider({ apiKey: "", fromEmail: "" }),
      (error) =>
        error instanceof ReminderConfigurationError &&
        error.message.includes("RESEND_API_KEY") &&
        error.message.includes("REMINDER_FROM_EMAIL"),
    );

    assert.throws(
      () =>
        createResendEmailProvider({
          apiKey: "re_test_OnlyApiKey",
          fromEmail: "",
        }),
      (error) =>
        error instanceof ReminderConfigurationError &&
        !error.message.includes("re_test_OnlyApiKey") &&
        error.message.includes("REMINDER_FROM_EMAIL"),
    );
  });

  it("builds POST https://api.resend.com/emails with Bearer auth, Idempotency-Key reminder:<id>, business-TZ formatting, and HTML escaping", async () => {
    const captured = [];
    const provider = createResendEmailProvider({
      apiKey: "re_test_WireKey_42",
      fromEmail: "Studio North <bookings@example.com>",
      transport: async (request) => {
        captured.push(request);
        return {
          status: 200,
          body: JSON.stringify({ id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" }),
        };
      },
    });

    const result = await provider.sendReminder(sampleRequest());
    assert.deepEqual(result, {
      ok: true,
      delivery: {
        providerMessageId: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794",
      },
    });

    assert.equal(captured.length, 1);
    const [req] = captured;
    assert.equal(req.method, "POST");
    assert.equal(req.url, RESEND_API_URL);
    assert.equal(req.headers.authorization, "Bearer re_test_WireKey_42");
    assert.equal(req.headers["idempotency-key"], `reminder:${REMINDER_ID}`);
    assert.equal(req.headers["content-type"], "application/json");
    assert.equal(req.headers.accept, "application/json");

    const payload = readJson(req.body);
    assert.equal(payload.from, "Studio North <bookings@example.com>");
    assert.deepEqual(payload.to, ["aarav@example.com"]);
    assert.equal(
      payload.subject,
      "Appointment reminder: Cut & Style at Studio <North & Co>",
    );

    // Formatted in Asia/Kolkata (2:30 PM – 3:15 PM), regardless of host TZ.
    assert.match(payload.text, /Nov 15, 2027/);
    assert.match(payload.text, /2:30 PM – 3:15 PM \(Asia\/Kolkata\)/);
    assert.match(payload.text, new RegExp(BOOKING_ID));

