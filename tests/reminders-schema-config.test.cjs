"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { mkdtempSync, readdirSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { after, before, beforeEach, describe, it } = require("node:test");
const { sql } = require("drizzle-orm");

require("./support/load-typescript.cjs").install();

const { REMINDER_ENV_KEYS } = require("@/config/env");
const { PROVIDER_REQUEST_TIMEOUT_MS } = require("@/config/payments");
const {
  EMAIL_REMINDER_ENVIRONMENT_VARIABLES,
  REMINDER_CLAIM_LEASE_SECONDS,
  REMINDER_ENVIRONMENT_VARIABLES,
  REMINDER_LEAD_MINUTES,
  REMINDER_MAX_ATTEMPTS,
  REMINDER_MIN_LEAD_MINUTES,
  REMINDER_SWEEP_BATCH_LIMIT,
  RESEND_API_URL,
  WHATSAPP_ENVIRONMENT_VARIABLES,
  WHATSAPP_GRAPH_API_VERSION,
  WHATSAPP_GRAPH_BASE_URL,
} = require("@/config/reminders");
const {
  addBooking,
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");
const { readSource } = require("./support/sources.cjs");

const ROOT = join(__dirname, "..");
const NAMES = [...REMINDER_ENVIRONMENT_VARIABLES];
const EMPTY_ENV = join(
  mkdtempSync(join(tmpdir(), "reminders-config-")),
  "empty.env",
);
writeFileSync(EMPTY_ENV, "");

const PROBE = `
require("./tests/support/load-typescript.cjs").install();
const { env } = require("@/config/env");
const names = ${JSON.stringify(NAMES)};
try {
  const resolved = typeof env.DATABASE_URL === "string";
  const present = names.filter((name) => env[name] !== undefined);
  process.stdout.write(JSON.stringify({ resolved, present }));
} catch (error) {
  process.stderr.write(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
`;

function resolveIn(mutations) {
  const childEnv = { ...process.env };
  for (const name of NAMES) {
    delete childEnv[name];
  }
  delete childEnv.NODE_OPTIONS;
  Object.assign(childEnv, mutations);

  const run = spawnSync(
    process.execPath,
    [`--env-file=${EMPTY_ENV}`, "-e", PROBE],
    { cwd: ROOT, env: childEnv, encoding: "utf8" },
  );

  return {
    status: run.status,
    stdout: run.stdout ?? "",
    stderr: run.stderr ?? "",
    answer: () => JSON.parse(run.stdout ?? "{}"),
  };
}

function pgCodeOf(error) {
  return error?.cause?.code ?? error?.code ?? null;
}

function pgConstraintOf(error) {
  return error?.cause?.constraint ?? error?.constraint ?? null;
}

