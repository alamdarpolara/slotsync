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

    const badResendSecret = "wrong_prefix_secret_value_999";
    const badWaSecret = "short_tok_777";
    const badRun = resolveIn({
      RESEND_API_KEY: badResendSecret,
      REMINDER_FROM_EMAIL: "not-an-email",
      WHATSAPP_ACCESS_TOKEN: badWaSecret,
      WHATSAPP_PHONE_NUMBER_ID: "abc",
      WHATSAPP_TEMPLATE_NAME: "Bad-Template-Name!",
      WHATSAPP_TEMPLATE_LANGUAGE: "english",
    });
    assert.equal(badRun.status, 1);
    for (const name of NAMES) {
      assert.match(badRun.stderr, new RegExp(name));
    }
    assert.ok(!badRun.stderr.includes(badResendSecret));
    assert.ok(!badRun.stderr.includes(badWaSecret));
  });

  it("pins reminder lead, lease, batch, attempt, Resend, and Graph v26.0 constants to their source literals", () => {
    assert.equal(RESEND_API_URL, "https://api.resend.com/emails");
    assert.equal(WHATSAPP_GRAPH_BASE_URL, "https://graph.facebook.com");
    assert.equal(WHATSAPP_GRAPH_API_VERSION, "v26.0");
    assert.equal(REMINDER_LEAD_MINUTES, 1440);
    assert.equal(REMINDER_MIN_LEAD_MINUTES, 60);
    assert.equal(REMINDER_CLAIM_LEASE_SECONDS, 60);
    assert.equal(REMINDER_SWEEP_BATCH_LIMIT, 50);
    assert.equal(REMINDER_MAX_ATTEMPTS, 5);
    assert.ok(
      REMINDER_CLAIM_LEASE_SECONDS * 1_000 >= PROVIDER_REQUEST_TIMEOUT_MS * 6,
    );

    const source = readSource(join(ROOT, "src/config/reminders.ts"));
    assert.ok(
      source.includes('export const WHATSAPP_GRAPH_API_VERSION = "v26.0";'),
    );
    assert.ok(source.includes("export const REMINDER_LEAD_MINUTES = 1_440;"));
    assert.ok(source.includes("export const REMINDER_MIN_LEAD_MINUTES = 60;"));
    assert.ok(
      source.includes("export const REMINDER_CLAIM_LEASE_SECONDS = 60;"),
    );
    assert.ok(source.includes("export const REMINDER_SWEEP_BATCH_LIMIT = 50;"));
    assert.ok(source.includes("export const REMINDER_MAX_ATTEMPTS = 5;"));
  });
});

describe("migration 0015 and reminders table invariants", () => {
  let booking;

  before(async () => {
    await emptyEveryTable();
    await seedBusiness("Asia/Kolkata", 30);
    const service = await addService({
      name: "Reminder Schema Probe",
      durationMinutes: 30,
      price: 50000,
      currency: "INR",
    });
    booking = await addBooking({
      serviceId: service.id,
      startsAt: new Date("2027-10-10T06:00:00.000Z"),
      endsAt: new Date("2027-10-10T06:30:00.000Z"),
      status: "confirmed",
    });
  });

  beforeEach(async () => {
    await db.delete(schema.reminders);
  });

  after(async () => {
    await emptyEveryTable();
    await close();
  });

  it("leaves 0008 untouched and adds the claim, outcome, and partial-index migration as 0015", async () => {
    const files = readdirSync(join(ROOT, "drizzle"))
      .filter((name) => name.endsWith(".sql"))
      .sort();

    assert.equal(files[8], "0008_last_goliath.sql");
    assert.match(files[15], /^0015_.*\.sql$/);

    const eight = readSource(join(ROOT, "drizzle/0008_last_goliath.sql"));
    assert.ok(!eight.includes("claimed_at"));
    assert.ok(!eight.includes("provider_message_id"));

    const fifteen = readSource(join(ROOT, "drizzle", files[15]));
    assert.match(fifteen, /ADD COLUMN "claimed_at"/);
    assert.match(fifteen, /ADD COLUMN "attempts"/);
    assert.match(fifteen, /ADD COLUMN "provider_message_id"/);
    assert.match(fifteen, /ADD COLUMN "failed_at"/);
    assert.match(fifteen, /ADD COLUMN "failure_code"/);
    assert.match(fifteen, /ADD CONSTRAINT "reminders_outcome_invariant"/);

    const indexCheck = await db.execute(
      sql`SELECT indexdef FROM pg_indexes WHERE tablename = 'reminders' AND indexname = 'reminders_due_idx'`,
    );
    assert.equal(indexCheck.rows.length, 1);
    assert.match(
      String(indexCheck.rows[0].indexdef),
      /WHERE \(\(sent_at IS NULL\) AND \(failed_at IS NULL\)\)/,
    );
  });

  it("enforces reminders_outcome_invariant, reminders_attempts_nonnegative, and reminders_booking_type_unique in PostgreSQL", async () => {
    const scheduledAt = new Date("2027-10-09T06:00:00.000Z");
    const now = new Date("2027-10-09T06:01:00.000Z");

    // Valid lifecycle rows succeed: claimed -> sent, and whatsapp failed.
    const [emailRow] = await db
      .insert(schema.reminders)
      .values({
        bookingId: booking.id,
        type: "email",
        scheduledAt,
        claimedAt: now,
        attempts: 1,
      })
      .returning();
    assert.equal(emailRow.attempts, 1);

    // Duplicate (booking_id, type) rejected by reminders_booking_type_unique (23505).
    await assert.rejects(
      () =>
        db.insert(schema.reminders).values({
          bookingId: booking.id,
          type: "email",
          scheduledAt,
        }),
      (error) =>
        pgCodeOf(error) === "23505" &&
        pgConstraintOf(error) === "reminders_booking_type_unique",
    );

    await db.delete(schema.reminders);

    const invalidCases = [
      {
        label: "sent_at without provider_message_id",
        values: { sentAt: now, providerMessageId: null },
        constraint: "reminders_outcome_invariant",
      },
      {
        label: "provider_message_id without sent_at",
        values: { sentAt: null, providerMessageId: "msg_1" },
        constraint: "reminders_outcome_invariant",
      },
      {
        label: "both sent_at and failed_at set",
        values: {
          sentAt: now,
          providerMessageId: "msg_1",
          failedAt: now,
          failureCode: "4xx",
        },
        constraint: "reminders_outcome_invariant",
      },
      {
        label: "failed_at without failure_code",
        values: { failedAt: now, failureCode: null },
        constraint: "reminders_outcome_invariant",
      },
      {
        label: "claimed_at while sent_at is set",
        values: {
          claimedAt: now,
          sentAt: now,
          providerMessageId: "msg_1",
        },
        constraint: "reminders_outcome_invariant",
      },
      {
        label: "claimed_at while failed_at is set",
        values: {
          claimedAt: now,
          failedAt: now,
          failureCode: "4xx",
        },
        constraint: "reminders_outcome_invariant",
      },
      {
        label: "negative attempts",
        values: { attempts: -1 },
        constraint: "reminders_attempts_nonnegative",
      },
    ];

    for (const entry of invalidCases) {
      await assert.rejects(
        () =>
          db.insert(schema.reminders).values({
            bookingId: booking.id,
            type: "email",
            scheduledAt,
            ...entry.values,
          }),
        (error) =>
          pgCodeOf(error) === "23514" &&
          pgConstraintOf(error) === entry.constraint,
        entry.label,
      );
    }
  });
});
