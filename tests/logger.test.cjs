"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

// Required before loading webhook routes so synthetic Razorpay/Stripe env variables are available.
require("./support/razorpay-provider.cjs");
require("./support/stripe-provider.cjs");

const {
  readSource,
  repoRelative,
  sourcesInSrc,
  stripComments,
} = require("./support/sources.cjs");

const {
  REDACTED_EMAIL_VALUE,
  REDACTED_PHONE_VALUE,
  REDACTED_VALUE,
  createLogger,
  formatStructuredLog,
  sanitizeLogFields,
  scrubLogText,
} = require("@/lib/logger");
const {
  createWebhookHandler: createRazorpayWebhookHandler,
} = require("@/app/api/webhooks/razorpay/route");
const {
  createWebhookHandler: createStripeWebhookHandler,
} = require("@/app/api/webhooks/stripe/route");

const FIXED_NOW = new Date("2028-07-01T10:20:30.000Z");

describe("structured no-PII logger (src/lib/logger.ts)", () => {
  it("emits single-line JSON records across info, warn, and error with deterministic timestamps", () => {
    const emitted = [];
    const log = createLogger({
      now: () => FIXED_NOW,
      sink: (level, line) => emitted.push({ level, line }),
    });

    log.info("job.sweep.completed", { sweep: "holds", expiredCount: 2 });
    log.warn("rate_limit.refused", {
      routeClass: "hold",
      retryAfterMs: 599885,
    });
    log.error("job.sweep.failed", {
      sweep: "reminders",
      error: new TypeError("secret customer@example.com inside error message"),
    });

    assert.equal(emitted.length, 3);
    for (const item of emitted) {
      assert.equal(item.line.split("\n").length, 1);
      const parsed = JSON.parse(item.line);
      assert.equal(parsed.level, item.level);
      assert.equal(parsed.timestamp, FIXED_NOW.toISOString());
    }

    const errRecord = JSON.parse(emitted[2].line);
    assert.deepEqual(errRecord.error, { errorName: "TypeError" });
    assert.ok(!emitted[2].line.includes("customer@example.com"));
    assert.ok(!emitted[2].line.includes("stack"));
  });

  it("redacts sensitive keys (PII, raw webhook bodies, signatures, headers, IPs, secrets) recursively", () => {
    const sanitized = sanitizeLogFields({
      bookingId: "00000000-0000-4000-8000-000000000001",
      customerName: "Priya Sharma",
      customerEmail: "priya@example.com",
      customerPhone: "+919876543210",
      rawBody: '{"email":"priya@example.com"}',
      signature: "t=123,v1=deadbeef",
      stripeSignature: "t=123,v1=deadbeef",
      authorization: "Bearer topsecret",
      cookie: "__session=abc",
      ip: "203.0.113.7",
      nested: {
        recipient: "+919876543210",
        apiKey: "secret-api-key",
        provider: "razorpay",
      },
    });

    assert.equal(sanitized.bookingId, "00000000-0000-4000-8000-000000000001");
    assert.equal(sanitized.customerName, REDACTED_VALUE);
    assert.equal(sanitized.customerEmail, REDACTED_VALUE);
    assert.equal(sanitized.customerPhone, REDACTED_VALUE);
    assert.equal(sanitized.rawBody, REDACTED_VALUE);
    assert.equal(sanitized.signature, REDACTED_VALUE);
    assert.equal(sanitized.stripeSignature, REDACTED_VALUE);
    assert.equal(sanitized.authorization, REDACTED_VALUE);
    assert.equal(sanitized.cookie, REDACTED_VALUE);
    assert.equal(sanitized.ip, REDACTED_VALUE);
    assert.deepEqual(sanitized.nested, {
      recipient: REDACTED_VALUE,
      apiKey: REDACTED_VALUE,
      provider: "razorpay",
    });
  });

  it("scrubs embedded emails, phones, tokens, credential URLs, and CRLF log injection while preserving UUIDs and prices", () => {
    const syntheticStripeKey = ["sk", "test", "LoggerProbeKey123456"].join("_");
    const syntheticWebhookSecret = ["whsec", "LoggerProbeSecret123456"].join(
      "_",
    );
    const raw =
      `Failure for alice.smith@example.org / +919876543210 / 9876543210\r\n` +
      `FORGED_LINE url=postgresql://dbuser:dbpass@localhost:5432/slotsync ` +
      `auth=Bearer my.jwt.token key=${syntheticStripeKey} wh=${syntheticWebhookSecret} ` +
      `id=00000000-0000-4000-8000-000000000001 price=XYZ 123450 window=599885ms`;

    const scrubbed = scrubLogText(raw);
    assert.equal(scrubbed.split("\n").length, 1);
    assert.ok(!scrubbed.includes("\r"));
    assert.ok(!scrubbed.includes("alice.smith@example.org"));
    assert.ok(!scrubbed.includes("+919876543210"));
    assert.ok(!scrubbed.includes("9876543210"));
    assert.ok(!scrubbed.includes("dbuser:dbpass"));
    assert.ok(!scrubbed.includes("my.jwt.token"));
    assert.ok(!scrubbed.includes(syntheticStripeKey));
    assert.ok(!scrubbed.includes(syntheticWebhookSecret));
    assert.ok(scrubbed.includes(REDACTED_EMAIL_VALUE));
    assert.ok(scrubbed.includes(REDACTED_PHONE_VALUE));
    assert.ok(scrubbed.includes("00000000-0000-4000-8000-000000000001"));
    assert.ok(scrubbed.includes("XYZ 123450"));
    assert.ok(scrubbed.includes("599885ms"));

    const formatted = formatStructuredLog(
      "warn",
      "probe.event\r\ninjected",
      { detail: raw },
      FIXED_NOW,
    );
    assert.equal(formatted.split("\n").length, 1);
    const parsed = JSON.parse(formatted);
    assert.equal(parsed.event, "probe.event injected");
  });

  it("emits structured PII-free JSON on default Razorpay and Stripe webhook rejections without echoing body or signature", async () => {
    const warnings = [];
    const originalWarn = console.warn;
    console.warn = (...parts) => warnings.push(parts.join(" "));

    try {
      const rzpPost = createRazorpayWebhookHandler({ now: () => FIXED_NOW });
      const stripePost = createStripeWebhookHandler({ now: () => FIXED_NOW });

      const rzpRes = await rzpPost(
        new Request("https://slotsync.example/api/webhooks/razorpay", {
          method: "POST",
          headers: {
            "x-razorpay-signature": "forged_sig_secret_value",
            "x-razorpay-event-id": "evt_bad_1",
          },
          body: JSON.stringify({
            customer_email: "attacker.victim@example.com",
            customer_phone: "+919876543210",
          }),
        }),
      );
      assert.equal(rzpRes.status, 400);

      const stripeRes = await stripePost(
        new Request("https://slotsync.example/api/webhooks/stripe", {
          method: "POST",
          headers: {
            "stripe-signature": "t=100,v1=forged_stripe_sig_value",
          },
          body: JSON.stringify({
            customer_details: {
              name: "Secret Person",
              email: "secret.person@example.com",
            },
          }),
        }),
      );
      assert.equal(stripeRes.status, 400);
    } finally {
      console.warn = originalWarn;
    }

    assert.equal(warnings.length, 2);
    for (const line of warnings) {
      assert.equal(line.split("\n").length, 1);
      const parsed = JSON.parse(line);
      assert.equal(parsed.level, "warn");
      assert.equal(parsed.event, "webhook.rejected");
      assert.ok(!line.includes("forged_sig_secret_value"));
      assert.ok(!line.includes("forged_stripe_sig_value"));
      assert.ok(!line.includes("attacker.victim@example.com"));
      assert.ok(!line.includes("secret.person@example.com"));
      assert.ok(!line.includes("Secret Person"));
      assert.ok(!line.includes("+919876543210"));
    }
  });

  it("is the only file under src/ that calls console.* directly", () => {
    const callers = sourcesInSrc()
      .filter((file) =>
        /\bconsole\.(?:log|info|warn|error|debug)\s*\(/.test(
          stripComments(readSource(file)),
        ),
      )
      .map(repoRelative)
      .sort();

    assert.deepEqual(callers, ["src/lib/logger.ts"]);
  });
});
