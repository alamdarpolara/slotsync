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

describe("reminder configuration and optional Resend + WhatsApp environment variables", () => {
  it("declares matching keys across reminders.ts, env.ts, and .env.example", () => {
    assert.deepEqual(
      [...EMAIL_REMINDER_ENVIRONMENT_VARIABLES],
      ["RESEND_API_KEY", "REMINDER_FROM_EMAIL"],
    );
    assert.deepEqual(
      [...WHATSAPP_ENVIRONMENT_VARIABLES],
      [
        "WHATSAPP_ACCESS_TOKEN",
        "WHATSAPP_PHONE_NUMBER_ID",
        "WHATSAPP_TEMPLATE_NAME",
        "WHATSAPP_TEMPLATE_LANGUAGE",
      ],
    );
    assert.deepEqual(NAMES, [
      "RESEND_API_KEY",
      "REMINDER_FROM_EMAIL",
      "WHATSAPP_ACCESS_TOKEN",
      "WHATSAPP_PHONE_NUMBER_ID",
      "WHATSAPP_TEMPLATE_NAME",
      "WHATSAPP_TEMPLATE_LANGUAGE",
    ]);
    assert.deepEqual([...REMINDER_ENV_KEYS].sort(), [...NAMES].sort());

    const example = readSource(join(ROOT, ".env.example"));
    for (const name of NAMES) {
      assert.ok(example.includes(`${name}=`), `.env.example documents ${name}`);
    }
  });

  it("resolves when absent, accepts well-shaped values, and refuses placeholders and bad shapes without echoing secrets", () => {
    const absent = resolveIn({});
    assert.equal(absent.status, 0, absent.stderr);
    assert.deepEqual(absent.answer(), { resolved: true, present: [] });

    const allSix = resolveIn({
      RESEND_API_KEY: "re_test_ProbeKey_01",
      REMINDER_FROM_EMAIL: "bookings@example.com",
      WHATSAPP_ACCESS_TOKEN: "probe_whatsapp_system_token_12345",
      WHATSAPP_PHONE_NUMBER_ID: "123456789012345",
      WHATSAPP_TEMPLATE_NAME: "appointment_reminder_v1",
      WHATSAPP_TEMPLATE_LANGUAGE: "en_US",
    });
    assert.equal(allSix.status, 0, allSix.stderr);
    assert.deepEqual(allSix.answer().present.sort(), [...NAMES].sort());

    const displaySender = resolveIn({
      RESEND_API_KEY: "re_test_ProbeKey_02",
      REMINDER_FROM_EMAIL: "Acceptance Studio <bookings@example.com>",
      WHATSAPP_TEMPLATE_LANGUAGE: "en",
    });
    assert.equal(displaySender.status, 0, displaySender.stderr);

    const exampleLines = Object.fromEntries(
      readSource(join(ROOT, ".env.example"))
        .split("\n")
        .map((line) => /^([A-Z0-9_]+)=(.*)$/.exec(line))
        .filter(Boolean)
        .filter((match) => NAMES.includes(match[1]))
        .map((match) => [match[1], match[2]]),
    );
    const placeholderRun = resolveIn(exampleLines);
    assert.equal(placeholderRun.status, 1);
    for (const name of NAMES) {
      assert.match(placeholderRun.stderr, new RegExp(name));
    }

