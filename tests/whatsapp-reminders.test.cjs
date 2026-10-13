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
        error.message.includes("WHATSAPP_PHONE_NUMBER_ID"),
    );
  });

  it("posts a Graph v26.0 template message with Bearer auth, E.164 recipient, sanitized 4-parameter body, and business-TZ time", async () => {
    const captured = [];
    const provider = createWhatsAppReminderProvider({
      accessToken: "whatsapp_test_bearer_token_01",
      phoneNumberId: "109876543210123",
      templateName: "appointment_reminder",
      templateLanguage: "en_US",
      transport: async (req) => {
        captured.push(req);
        return {
          status: 200,
          body: JSON.stringify({
            messaging_product: "whatsapp",
            contacts: [{ input: "+919876543210", wa_id: "919876543210" }],
            messages: [{ id: "wamid.HBgMOTE5ODc2NTQzMjEwFQIAERgS" }],
          }),
        };
      },
    });

    // Also verifies national number normalization in Asia/Kolkata (`09876543210` -> `+919876543210`).
    const result = await provider.sendReminder(
      sampleRequest({ customerPhone: "09876543210" }),
    );
    assert.deepEqual(result, {
      ok: true,
      delivery: {
        providerMessageId: "wamid.HBgMOTE5ODc2NTQzMjEwFQIAERgS",
      },
    });

    assert.equal(captured.length, 1);
    const [req] = captured;
    assert.equal(req.method, "POST");
    assert.equal(
      req.url,
      `${WHATSAPP_GRAPH_BASE_URL}/${WHATSAPP_GRAPH_API_VERSION}/109876543210123/messages`,
    );
    assert.equal(
      req.headers.authorization,
      "Bearer whatsapp_test_bearer_token_01",
    );
    assert.equal(req.headers["content-type"], "application/json");

    const payload = readJson(req.body);
    assert.equal(payload.messaging_product, "whatsapp");
    assert.equal(payload.recipient_type, "individual");
    assert.equal(payload.to, "+919876543210");
    assert.equal(payload.type, "template");
    assert.equal(payload.template.name, "appointment_reminder");
    assert.deepEqual(payload.template.language, { code: "en_US" });
    assert.equal(payload.template.components.length, 1);
    assert.equal(payload.template.components[0].type, "body");
    assert.deepEqual(payload.template.components[0].parameters, [
      { type: "text", text: "Rohan Mehta" },
      { type: "text", text: "Studio South" },
      { type: "text", text: "Beard Trim" },
      {
        type: "text",
        text: "Mon, Nov 15, 2027, 2:30 PM – 3:00 PM (Asia/Kolkata)",
      },
    ]);
  });

  it("refuses invalid phones before calling Transport and maps Graph 429/4xx/5xx/timeout/malformed without echoing PII", async () => {
    let calls = 0;
    const provider = createWhatsAppReminderProvider({
      accessToken: "whatsapp_test_bearer_token_02",
      phoneNumberId: "109876543210123",
      templateName: "appointment_reminder",
      templateLanguage: "en",
      transport: async () => {
        calls += 1;
        return { status: 200, body: "{}" };
      },
    });

    const invalidPhone = await provider.sendReminder(
      sampleRequest({ customerPhone: "0000000000" }),
    );
    assert.equal(invalidPhone.ok, false);
    assert.equal(invalidPhone.failure.reason, "refused");
    assert.equal(invalidPhone.failure.code, "invalid_recipient");
    assert.ok(!String(invalidPhone.failure.message).includes("0000000000"));
    assert.equal(calls, 0);

    const scenarios = [
      {
        label: "429 Graph rate limit",
        transport: async () => ({
          status: 429,
          body: JSON.stringify({
            error: {
              message: "Rate limit hit for +919876543210",
              code: 130429,
            },
          }),
        }),
        expected: { reason: "rate_limited", code: "graph_130429" },
      },
      {
        label:
          "400 template param mismatch (#132000) with PII in upstream error",
        transport: async () => ({
          status: 400,
          body: JSON.stringify({
            error: {
              message:
                "(#132000) Number of parameters does not match for Rohan Mehta +919876543210",
              code: 132000,
            },
          }),
        }),
        expected: { reason: "refused", code: "graph_132000" },
      },
      {
        label: "502 gateway error",
        transport: async () => ({ status: 502, body: "Bad Gateway" }),
        expected: { reason: "unavailable", code: "http_502" },
      },
      {
        label: "timeout",
        transport: async () => {
          const err = new Error("aborted");
          err.name = "AbortError";
          throw err;
        },
        expected: { reason: "timeout", code: "timeout" },
      },
      {
        label: "200 with empty messages array",
        transport: async () => ({
          status: 200,
          body: JSON.stringify({ messaging_product: "whatsapp", messages: [] }),
        }),
        expected: { reason: "malformed", code: "malformed_response" },
      },
    ];

    const req = sampleRequest();
    for (const scenario of scenarios) {
      const p = createWhatsAppReminderProvider({
        accessToken: "whatsapp_test_bearer_token_03",
        phoneNumberId: "109876543210123",
        templateName: "appointment_reminder",
        templateLanguage: "en",
        transport: scenario.transport,
      });
      const res = await p.sendReminder(req);
      assert.equal(res.ok, false, scenario.label);
      assert.equal(
        res.failure.reason,
        scenario.expected.reason,
        scenario.label,
      );
      assert.equal(res.failure.code, scenario.expected.code, scenario.label);
      assert.ok(
        !String(res.failure.message ?? "").includes("+919876543210"),
        scenario.label,
      );
      assert.ok(
        !String(res.failure.message ?? "").includes("Rohan"),
        scenario.label,
      );
    }
  });
});
