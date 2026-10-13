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

    // HTML escapes customer, business, and service fields so angle brackets/quotes cannot inject tags.
    assert.ok(payload.html.includes("Aarav &quot;AJ&quot; &lt;Patel&gt;"));
    assert.ok(payload.html.includes("Studio &lt;North &amp; Co&gt;"));
    assert.ok(payload.html.includes("Cut &amp; Style"));
    assert.ok(!payload.html.includes("<Patel>"));
    assert.ok(!payload.html.includes("<North & Co>"));
  });

  it("maps 429 to retryable rate_limited, 4xx to permanent refused with safe error slug and no PII, 5xx/network to unavailable, timeout to timeout, and id-less 2xx to malformed", async () => {
    const scenarios = [
      {
        label: "429 rate limit",
        transport: async () => ({
          status: 429,
          body: JSON.stringify({
            name: "rate_limit_exceeded",
            message: "Too many emails to aarav@example.com",
          }),
        }),
        expected: { reason: "rate_limited", code: "rate_limit_exceeded" },
      },
      {
        label: "422 validation error with PII in upstream message",
        transport: async () => ({
          status: 422,
          body: JSON.stringify({
            name: "validation_error",
            message: "Invalid recipient aarav@example.com for Aarav",
          }),
        }),
        expected: { reason: "refused", code: "validation_error" },
      },
      {
        label: "403 non-JSON body",
        transport: async () => ({
          status: 403,
          body: "Forbidden for aarav@example.com",
        }),
        expected: { reason: "refused", code: "http_403" },
      },
      {
        label: "503 server error",
        transport: async () => ({
          status: 503,
          body: "Service Unavailable",
        }),
        expected: { reason: "unavailable", code: "http_503" },
      },
      {
        label: "network rejection",
        transport: async () => {
          throw new Error("ECONNRESET");
        },
        expected: { reason: "unavailable", code: "network_unreachable" },
      },
      {
        label: "AbortSignal timeout",
        transport: async () => {
          const err = new Error("timed out");
          err.name = "TimeoutError";
          throw err;
        },
        expected: { reason: "timeout", code: "timeout" },
      },
      {
        label: "200 without id",
        transport: async () => ({
          status: 200,
          body: JSON.stringify({ ok: true }),
        }),
        expected: { reason: "malformed", code: "malformed_response" },
      },
    ];

    const req = sampleRequest();

    for (const scenario of scenarios) {
      const provider = createResendEmailProvider({
        apiKey: "re_test_ScenarioKey",
        fromEmail: "bookings@example.com",
        transport: scenario.transport,
      });
      const result = await provider.sendReminder(req);
      assert.equal(result.ok, false, scenario.label);
      assert.equal(
        result.failure.reason,
        scenario.expected.reason,
        scenario.label,
      );
      assert.equal(result.failure.code, scenario.expected.code, scenario.label);
      assert.ok(
        !String(result.failure.message ?? "").includes("aarav@example.com"),
        `${scenario.label} must not echo customerEmail`,
      );
      assert.ok(
        !String(result.failure.message ?? "").includes("Aarav"),
        `${scenario.label} must not echo customerName`,
      );
    }
  });
});
