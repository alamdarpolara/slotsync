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

