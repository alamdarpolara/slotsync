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

