"use strict";

const assert = require("node:assert/strict");
const { after, beforeEach, describe, it } = require("node:test");

const { renderedMarkup } = require("./support/render-markup.cjs");

require("./support/load-typescript.cjs").install();

const {
  addService,
  availabilityActions,
  close,
  emptyEveryTable,
  resetRateLimits,
  settingsActions,
  signInAs,
} = require("./support/harness.cjs");
const React = require("react");

const {
  readInAppSchedulerGate,
  readIntegrationStatusSummary,
} = require("@/config/env");
const { withSweepAdvisoryLock } = require("@/db/queries/jobs");
const { registerInstrumentation } = require("@/instrumentation");
const { readBookingPage } = require("@/services/booking");
const { holdSlot } = require("@/services/hold");
const {
  ensureInAppSchedulerStarted,
  isInAppSchedulerRunning,
  resetInAppScheduler,
} = require("@/services/jobs");
const { readOwnerSettings } = require("@/services/settings");
const { OwnerSettingsRoute } = require("@/components/dashboard/settings-route");
const { DASHBOARD_SETTINGS_PATH } = require("@/lib/links");

after(async () => {
  await resetInAppScheduler();
  await emptyEveryTable();
  await close();
});

describe("Bug 1 — background sweep scheduler bootstrap & PostgreSQL advisory locks", () => {
  it("gates in-app scheduler startup cleanly across NODE_ENV, NEXT_PHASE, and ENABLE_BACKGROUND_JOBS", () => {
    assert.deepEqual(
      readInAppSchedulerGate({
        NODE_ENV: "development",
        ENABLE_BACKGROUND_JOBS: undefined,
      }),
      { enabled: true, reason: "development_default" },
    );
    assert.deepEqual(
      readInAppSchedulerGate({
        NODE_ENV: "production",
        ENABLE_BACKGROUND_JOBS: undefined,
      }),
      { enabled: true, reason: "production_default" },
    );
    assert.deepEqual(
      readInAppSchedulerGate({
        NODE_ENV: "production",
        ENABLE_BACKGROUND_JOBS: "true",
      }),
      { enabled: true, reason: "enabled_by_env" },
    );
    assert.deepEqual(
      readInAppSchedulerGate({
        NODE_ENV: "development",
        ENABLE_BACKGROUND_JOBS: "false",
      }),
      { enabled: false, reason: "disabled_by_env" },
    );
    assert.deepEqual(
      readInAppSchedulerGate({
        NODE_ENV: "test",
        ENABLE_BACKGROUND_JOBS: undefined,
      }),
      { enabled: false, reason: "test_environment" },
    );
    assert.deepEqual(
      readInAppSchedulerGate({
        NODE_ENV: "production",
        NEXT_PHASE: "phase-production-build",
      }),
      { enabled: false, reason: "build_phase" },
    );
  });

  it("boots registerInstrumentation idempotently on globalThis and contains startup errors safely", async () => {
    await resetInAppScheduler();
    assert.equal(isInAppSchedulerRunning(), false);

    let customStartCalls = 0;
    const disabled = await registerInstrumentation({
      envOverrides: { NODE_ENV: "production", ENABLE_BACKGROUND_JOBS: "false" },
      start: async () => {
        customStartCalls += 1;
        return { started: true };
      },
    });
    assert.equal(disabled.enabled, false);
    assert.equal(disabled.started, false);
    assert.equal(customStartCalls, 0);

    const first = ensureInAppSchedulerStarted({
      intervals: {
        holdsMs: 600_000,
        remindersMs: 600_000,
        webhooksAndRefundsMs: 600_000,
        paymentReconciliationMs: 600_000,
      },
      sweeps: {
        holds: async () => ({ expiredCount: 0 }),
        reminders: async () => ({
          attempted: 0,
          sent: 0,
          retryableFailed: 0,
          permanentlyFailed: 0,
          skipped: 0,
          unconfiguredChannels: [],
          outcomes: [],
        }),
        webhooksAndRefunds: async () => ({
          strandedWebhooksFlagged: 0,
          refunds: { attempted: 0, refunded: 0, pending: 0, failed: 0 },
        }),
        paymentReconciliation: async () => ({ flaggedCount: 0 }),
      },
    });
    const second = ensureInAppSchedulerStarted({
      intervals: {
        holdsMs: 600_000,
        remindersMs: 600_000,
        webhooksAndRefundsMs: 600_000,
        paymentReconciliationMs: 600_000,
      },
    });
    assert.equal(first.started, true);
    assert.equal(second.started, false);
    assert.equal(isInAppSchedulerRunning(), true);
    await resetInAppScheduler();
    assert.equal(isInAppSchedulerRunning(), false);

    const faulted = await registerInstrumentation({
      envOverrides: { NODE_ENV: "production", ENABLE_BACKGROUND_JOBS: "true" },
      start: async () => {
        throw new Error("Simulated boot fault");
      },
    });
    assert.equal(faulted.enabled, true);
    assert.equal(faulted.started, false);
  });

