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

  it("serializes concurrent sweeps with session-scoped non-blocking PostgreSQL advisory locks", async () => {
    let releaseFirst;
    const firstAcquired = new Promise((resolve) => {
      releaseFirst = resolve;
    });
    let enteredFirst = false;
    let enteredSecond = false;

    const lockKey = 9901;
    const runnerOne = withSweepAdvisoryLock(lockKey, async () => {
      enteredFirst = true;
      await firstAcquired;
      return "winner";
    });

    await new Promise((resolve) => setTimeout(resolve, 40));

    const runnerTwoResult = await withSweepAdvisoryLock(lockKey, async () => {
      enteredSecond = true;
      return "duplicate";
    });

    releaseFirst();
    const runnerOneResult = await runnerOne;

    assert.equal(enteredFirst, true);
    assert.equal(enteredSecond, false);
    assert.deepEqual(runnerOneResult, { acquiredLock: true, value: "winner" });
    assert.deepEqual(runnerTwoResult, { acquiredLock: false });

    const runnerThreeResult = await withSweepAdvisoryLock(
      lockKey,
      async () => "next-tick",
    );
    assert.deepEqual(runnerThreeResult, {
      acquiredLock: true,
      value: "next-tick",
    });
  });
});

describe("Features 1 & 6 — /dashboard/settings Day-1 bootstrap, holdMinutes propagation, and system health", () => {
  beforeEach(async () => {
    await emptyEveryTable();
    await resetRateLimits();
    signInAs("owner");
  });

  it("bootstraps an unconfigured database from /dashboard/settings, propagates holdMinutes to /book holds, and detects off-grid services", async () => {
    const initialRead = await readOwnerSettings();
    assert.equal(initialRead.configured, false);

    signInAs("stranger");
    const deniedSave = await settingsActions.updateBusinessSettings({
      businessName: "Intruder",
      timezone: "Asia/Kolkata",
      slotIntervalMinutes: 30,
      holdMinutes: 15,
    });
    assert.equal(deniedSave.status, "denied");
    const deniedSweep = await settingsActions.runOwnerMaintenanceSweeps();
    assert.equal(deniedSweep.status, "denied");

    signInAs("owner");

    const badZone = await settingsActions.updateBusinessSettings({
      businessName: "Patan Clinic",
      timezone: "Mars/Olympus_Mons",
      slotIntervalMinutes: 30,
      holdMinutes: 20,
    });
    assert.equal(badZone.status, "invalid");

    const created = await settingsActions.updateBusinessSettings({
      businessName: "Patan Studio",
      timezone: "Asia/Kolkata",
      slotIntervalMinutes: 30,
      holdMinutes: 20,
    });
    assert.equal(created.status, "ok");
    assert.equal(created.data.businessName, "Patan Studio");
    assert.equal(created.data.holdMinutes, 20);

    await availabilityActions.updateWeeklyHours([
      { weekday: 1, hours: { opens: "09:00", closes: "17:00" } },
    ]);
    const service = await addService({
      name: "Consultation",
      durationMinutes: 60,
      price: 50000,
      currency: "INR",
    });

    const now = new Date("2027-08-09T02:00:00.000Z"); // Monday 2027-08-09 07:30 IST
    const bookingPage = await readBookingPage(
      { status: "valid", query: { service: service.id, date: "2027-08-09" } },
      { now },
    );
    assert.equal(bookingPage.holdMinutes, 20);

    const held = await holdSlot(
      {
        serviceId: service.id,
        startsAt: new Date("2027-08-09T04:30:00.000Z"),
        holdToken: "11111111-1111-4111-8111-111111111111",
      },
      { now },
    );
    assert.equal(held.status, "held");
    assert.equal(
      held.hold.holdExpiresAt.getTime() - now.getTime(),
      20 * 60_000,
    );

    const updated = await settingsActions.updateBusinessSettings({
      businessName: "Patan Studio Pro",
      timezone: "Asia/Kolkata",
      slotIntervalMinutes: 45,
      holdMinutes: 15,
    });
    assert.equal(updated.status, "ok");

    const afterUpdate = await readOwnerSettings({ now });
    assert.equal(afterUpdate.configured, true);
    assert.equal(afterUpdate.misalignedServicesCount, 1);

    const integrations = readIntegrationStatusSummary();
    assert.equal(integrations.length, 4);
    const serialized = JSON.stringify(integrations);
    assert.ok(!serialized.includes("sk_"));
    assert.ok(!serialized.includes("whsec_"));

    const sweepRun = await settingsActions.runOwnerMaintenanceSweeps();
    assert.equal(sweepRun.status, "ok");
    assert.equal(typeof sweepRun.data.expiredHolds, "number");

    const markup = await renderedMarkup({
      path: DASHBOARD_SETTINGS_PATH,
      render: () =>
        React.createElement(OwnerSettingsRoute, {
          onUpdateSettings: settingsActions.updateBusinessSettings,
          onRunMaintenanceSweeps: settingsActions.runOwnerMaintenanceSweeps,
        }),
    });
    assert.ok(markup.includes('data-settings-misaligned-services="true"'));
    assert.ok(markup.includes('data-integrations-status=""'));
    assert.ok(markup.includes('data-maintenance-sweeps-form=""'));
  });
});
