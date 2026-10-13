"use strict";

const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const {
  createFakeEmailProvider,
  createFakeReminderChannel,
} = require("@/services/reminders/fake");
const { isRetryableReminderFailure } = require("@/services/reminders/provider");

const ROOT = join(__dirname, "..");

const REMINDER_ID_ONE = "11111111-2222-4333-8444-555555555551";
const REMINDER_ID_TWO = "11111111-2222-4333-8444-555555555552";
const BOOKING_ID = "3f2b8c1e-6d4a-4f5b-9c2e-8a1d0e7f6b5c";

const FAILURE_REASONS = [
  "timeout",
  "rate_limited",
  "unavailable",
  "malformed",
  "refused",
  "not_configured",
];

function sampleRequest(overrides = {}) {
  return {
    reminderId: REMINDER_ID_ONE,
    bookingId: BOOKING_ID,
    businessName: "Acceptance Studio",
    businessTimezone: "Asia/Kolkata",
    serviceName: "Precision Cut",
    startsAt: new Date("2027-11-15T09:00:00.000Z"),
    endsAt: new Date("2027-11-15T09:30:00.000Z"),
    customerName: "Priya Sharma",
    customerEmail: "priya.contract@example.com",
    customerPhone: "+919876543210",
    ...overrides,
  };
}

function assertNoPiiLeak(text, request) {
  if (!text) return;
  assert.ok(
    !text.includes(request.customerEmail),
    "must not leak customerEmail",
  );
  assert.ok(
    !text.includes(request.customerPhone),
    "must not leak customerPhone",
  );
  assert.ok(!text.includes(request.customerName), "must not leak customerName");
}

function assertValidSuccess(result) {
  assert.equal(result.ok, true);
  assert.equal(typeof result.delivery?.providerMessageId, "string");
  assert.ok(
    result.delivery.providerMessageId.trim().length > 0,
    "providerMessageId must be a non-empty string",
  );
}

function assertValidFailure(result, expectedReason, request) {
  assert.equal(result.ok, false);
  assert.equal(result.failure.reason, expectedReason);
  assert.equal(typeof result.failure.code, "string");
  assert.ok(
    result.failure.code.trim().length > 0,
    "failure.code must be non-empty",
  );
  assertNoPiiLeak(result.failure.code, request);
  assertNoPiiLeak(result.failure.message, request);
}

function createFakeImplementation(channel) {
  const fake =
    channel === "email"
      ? createFakeEmailProvider()
      : createFakeReminderChannel({ channel });

  return {
    label: `fake-${channel}`,
    channel,
    provider: fake,
    failNextWith: (reason) =>
      fake.failNextWith({
        reason,
        code: `scripted_${reason}`,
        message: `Scripted ${reason} failure`,
      }),
    invalidRecipientOverride:
      channel === "email"
        ? { customerEmail: "not-an-email" }
        : { customerPhone: "abc" },
    dispatchedCount: () => fake.sent.length,
  };
}

function createResendImplementation() {
  const { createResendEmailProvider } = require("@/services/reminders/resend");
  let nextReason = null;
  let sentCount = 0;
  const idsByKey = new Map();

  const transport = async (request) => {
    const reason = nextReason;
    nextReason = null;

    if (reason === "timeout") {
      const error = new Error("aborted");
      error.name = "TimeoutError";
      throw error;
    }
    if (reason === "rate_limited") {
      return {
        status: 429,
        body: JSON.stringify({
          name: "rate_limit_exceeded",
          message: "Too many requests for priya.contract@example.com",
        }),
      };
    }
    if (reason === "unavailable") {
      return { status: 503, body: "upstream unavailable" };
    }
    if (reason === "malformed") {
      return { status: 200, body: JSON.stringify({ unexpected: true }) };
    }
    if (reason === "refused") {
      return {
        status: 422,
        body: JSON.stringify({
          name: "validation_error",
          message: "Invalid to field priya.contract@example.com",
        }),
      };
    }

    const key = request.headers["idempotency-key"];
    if (key && idsByKey.has(key)) {
      return {
        status: 200,
        body: JSON.stringify({ id: idsByKey.get(key) }),
      };
    }
    sentCount += 1;
    const id = `re_msg_${sentCount}`;
    if (key) idsByKey.set(key, id);
    return { status: 200, body: JSON.stringify({ id }) };
  };

  const configured = createResendEmailProvider({
    apiKey: "re_test_ContractKey",
    fromEmail: "Acceptance Studio <bookings@example.com>",
    transport,
  });

  let returnUnconfigured = false;

  return {
    label: "resend-email",
    channel: "email",
    provider: {
      channel: "email",
      async sendReminder(request) {
        if (returnUnconfigured) {
          returnUnconfigured = false;
          return {
            ok: false,
            failure: {
              reason: "not_configured",
              code: "not_configured",
              message: "Missing RESEND_API_KEY",
            },
          };
        }
        return configured.sendReminder(request);
      },
    },
    failNextWith(reason) {
      if (reason === "not_configured") {
        returnUnconfigured = true;
      } else {
        nextReason = reason;
      }
    },
    invalidRecipientOverride: { customerEmail: "invalid-address" },
    dispatchedCount: () => sentCount,
  };
}

function createWhatsAppImplementation() {
  const {
    createWhatsAppReminderProvider,
  } = require("@/services/reminders/whatsapp");
  let nextReason = null;
  let sentCount = 0;

  const transport = async () => {
    const reason = nextReason;
    nextReason = null;

    if (reason === "timeout") {
      const error = new Error("aborted");
      error.name = "TimeoutError";
      throw error;
    }
    if (reason === "rate_limited") {
      return {
        status: 429,
        body: JSON.stringify({
          error: {
            code: 130429,
            message: "Rate limit hit for +919876543210",
          },
        }),
      };
    }
    if (reason === "unavailable") {
      return { status: 502, body: "bad gateway" };
    }
    if (reason === "malformed") {
      return { status: 200, body: JSON.stringify({ messages: [] }) };
    }
    if (reason === "refused") {
      return {
        status: 400,
        body: JSON.stringify({
          error: {
            code: 100,
            message: "Invalid parameter +919876543210 for Priya Sharma",
          },
        }),
      };
    }

    sentCount += 1;
    return {
      status: 200,
      body: JSON.stringify({
        messaging_product: "whatsapp",
        messages: [{ id: `wamid.contract_${sentCount}` }],
      }),
    };
  };

  const configured = createWhatsAppReminderProvider({
    accessToken: "whatsapp_test_contract_token",
    phoneNumberId: "123456789012345",
    templateName: "appointment_reminder",
    templateLang: "en",
    transport,
  });

  let returnUnconfigured = false;

  return {
    label: "whatsapp-cloud",
    channel: "whatsapp",
    provider: {
      channel: "whatsapp",
      async sendReminder(request) {
        if (returnUnconfigured) {
          returnUnconfigured = false;
          return {
            ok: false,
            failure: {
              reason: "not_configured",
              code: "not_configured",
              message: "Missing WHATSAPP_ACCESS_TOKEN",
            },
          };
        }
        return configured.sendReminder(request);
      },
    },
    failNextWith(reason) {
      if (reason === "not_configured") {
        returnUnconfigured = true;
      } else {
        nextReason = reason;
      }
    },
    invalidRecipientOverride: { customerPhone: "not-a-phone" },
    dispatchedCount: () => sentCount,
  };
}

function enrolledImplementations() {
  const list = [
    () => createFakeImplementation("email"),
    () => createFakeImplementation("whatsapp"),
  ];

  if (existsSync(join(ROOT, "src/services/reminders/resend.ts"))) {
    list.push(() => createResendImplementation());
  }
  if (existsSync(join(ROOT, "src/services/reminders/whatsapp.ts"))) {
    list.push(() => createWhatsAppImplementation());
  }

  return list;
}

describe("ReminderChannel contract", () => {
  it("classifies retryable vs permanent reminder failure reasons unambiguously", () => {
    assert.equal(isRetryableReminderFailure("timeout"), true);
    assert.equal(isRetryableReminderFailure("rate_limited"), true);
    assert.equal(isRetryableReminderFailure("unavailable"), true);
    assert.equal(isRetryableReminderFailure("malformed"), true);
    assert.equal(isRetryableReminderFailure("refused"), false);
    assert.equal(isRetryableReminderFailure("not_configured"), false);
  });

  for (const build of enrolledImplementations()) {
    const probe = build();

    describe(`implementation: ${probe.label}`, () => {
      it("delivers a valid reminder with a non-empty providerMessageId and distinct ids per reminder", async () => {
        const harness = build();
        assert.equal(harness.provider.channel, harness.channel);

        const first = await harness.provider.sendReminder(
          sampleRequest({ reminderId: REMINDER_ID_ONE }),
        );
        assertValidSuccess(first);

        const second = await harness.provider.sendReminder(
          sampleRequest({ reminderId: REMINDER_ID_TWO }),
        );
        assertValidSuccess(second);
        assert.notEqual(
          first.delivery.providerMessageId,
          second.delivery.providerMessageId,
        );
        assert.equal(harness.dispatchedCount(), 2);
      });

      it("maps every failure reason without throwing and never echoes customer PII", async () => {
        const harness = build();
        const request = sampleRequest();

        for (const reason of FAILURE_REASONS) {
          harness.failNextWith(reason);
          const result = await harness.provider.sendReminder(request);
          assertValidFailure(result, reason, request);
        }
      });

      it("refuses a malformed recipient on its own channel without throwing or leaking PII", async () => {
        const harness = build();
        const badRequest = sampleRequest(harness.invalidRecipientOverride);
        const result = await harness.provider.sendReminder(badRequest);

        assertValidFailure(result, "refused", badRequest);
        assert.equal(harness.dispatchedCount(), 0);
      });
    });
  }

  it("negative controls: contract assertions reject an empty providerMessageId and a PII-leaking failure", async () => {
    const emptyIdResult = {
      ok: true,
      delivery: { providerMessageId: "   " },
    };
    assert.throws(() => assertValidSuccess(emptyIdResult), /non-empty string/);

    const request = sampleRequest();
    const leakyFailure = {
      ok: false,
      failure: {
        reason: "refused",
        code: "http_422",
        message: `Rejected recipient ${request.customerEmail}`,
      },
    };
    assert.throws(
      () => assertValidFailure(leakyFailure, "refused", request),
      /customerEmail/,
    );
  });
});
