"use strict";

// The migration the five approved schema gaps needed, and the rules it puts in the database.
//
// Five claims, one per gap:
//
//   1. a payment row is written before a payment exists, so it carries the provider's ORDER
//      reference and its PAYMENT reference is nullable — and two unpaid rows for two different
//      bookings do not collide on a null, while a real duplicate payment reference still does;
//   2. one booking mints one live order, so two clicks on a pay button are a constraint and not a
//      promise the service keeps — with `failed` excluded, because a declined card has to be
//      retryable on the same booking;
//   3. a captured payment that owes a refund can say so, and only a captured one can;
//   4. a webhook delivery records what came of it, so a refusal survives somewhere better than a log;
//   5. a webhook delivery can point at the booking it was about, and can point at nothing.
//
// Plus the two things that keep the migration honest: that it is one new file and that the twelve
// files before it are untouched, so the change was added rather than rewritten; and that the live
// database agrees with the TypeScript, read out of pg_indexes and information_schema rather than
// asserted from the schema module that generated it.
//
// Every refusal is read off the driver error's cause, because that is where PostgreSQL puts the
// SQLSTATE and the constraint name, and the constraint name is what src/db/errors.ts classifies on.

const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const { before, describe, it } = require("node:test");

const { and, eq, isNull, sql } = require("drizzle-orm");

const {
  addBooking,
  addService,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");

const { DbConflictError, classifyWriteError } = require("@/db/errors");

const ROOT = join(__dirname, "..");
const MIGRATION = "drizzle/0012_silly_omega_sentinel.sql";
// The one statement Prompt 29 needed: the row that claims a booking is committed before the
// provider is called, so at that moment there is no order reference to put in the column.
const ORDER_ID_MIGRATION = "drizzle/0013_good_shockwave.sql";
const REFUND_MIGRATION = "drizzle/0014_awesome_surge.sql";
const read = (path) => readFileSync(join(ROOT, path), "utf8");

const TIMEZONE = "Asia/Kolkata";

// Two bookings that cannot overlap, so bookings_no_overlap is never what a case is actually meeting.
const SLOT_ONE = {
  startsAt: "2027-06-15T05:00:00.000Z",
  endsAt: "2027-06-15T06:00:00.000Z",
};
const SLOT_TWO = {
  startsAt: "2027-06-15T07:00:00.000Z",
  endsAt: "2027-06-15T08:00:00.000Z",
};

const observed = {};

// The driver error PostgreSQL produced, which Drizzle wraps and leaves on `cause`.
function driverOf(error) {
  const cause = error?.cause ?? error;

  return { code: cause?.code, constraint: cause?.constraint };
}

// A direct insert into either ledger table, answering with the row or with the refusal, so a case can
// SQLSTATE and the constraint name instead of wrapping every write in its own try block.
async function insertRow(table, values) {
  try {
    const [row] = await db.insert(table).values(values).returning();

    return { row };
  } catch (error) {
    return { error, ...driverOf(error) };
  }
}

const paymentFor = (bookingId, overrides = {}) => ({
  bookingId,
  provider: "razorpay",
  providerOrderId: "order_probe_one",
  amount: 120000,
  currency: "INR",
  status: "created",
  ...overrides,
});

const webhookFor = (overrides = {}) => ({
  provider: "razorpay",
  providerEventId: "event_probe_one",
  eventType: "payment.captured",
  outcome: "confirmed",
  ...overrides,
});

async function clearLedger() {
  await db.delete(schema.payments);
  await db.delete(schema.webhookEvents);
}

before(async () => {
  await emptyEveryTable();
  await seedBusiness(TIMEZONE, 30);
  observed.service = await addService({
    name: "Priced",
    durationMinutes: 60,
    price: 120000,
    currency: "INR",
  });
  observed.one = await addBooking({
    serviceId: observed.service.id,
    status: "confirmed",
    ...SLOT_ONE,
  });
  observed.two = await addBooking({
    serviceId: observed.service.id,
    status: "confirmed",
    ...SLOT_TWO,
  });
});

describe("the migration itself", () => {
  it("is one new file carrying the twelve approved statements, and nothing else", () => {
    const migration = read(MIGRATION);
    const statements = migration
      .split("--> statement-breakpoint")
      .map((statement) => statement.trim())
      .filter((statement) => statement.length > 0);

    assert.equal(
      statements.length,
      12,
      "twelve statements: the approved DDL and no seventh change beside it",
    );

    for (const expected of [
      'ALTER TABLE "payments" DROP CONSTRAINT "payments_provider_reference_unique";',
      'ALTER TABLE "payments" ALTER COLUMN "provider_payment_id" DROP NOT NULL;',
      'ALTER TABLE "payments" ADD COLUMN "provider_order_id" text NOT NULL;',
      'ALTER TABLE "payments" ADD COLUMN "refund_required" boolean DEFAULT false NOT NULL;',
      'ALTER TABLE "webhook_events" ADD COLUMN "outcome" text NOT NULL;',
      'ALTER TABLE "webhook_events" ADD COLUMN "refusal" text;',
      'ALTER TABLE "webhook_events" ADD COLUMN "booking_id" uuid;',
      'ADD CONSTRAINT "webhook_events_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id")',
      'CREATE UNIQUE INDEX "payments_provider_reference_unique"',
      'CREATE UNIQUE INDEX "payments_booking_live_unique"',
      'ADD CONSTRAINT "payments_provider_order_unique" UNIQUE("provider","provider_order_id");',
      'ADD CONSTRAINT "payments_refund_only_when_captured"',
    ]) {
      assert.ok(migration.includes(expected), `missing: ${expected}`);
    }

    // Both partial predicates, exactly as approved: nulls excluded by name rather than left to a
    // null-handling rule, and failed attempts excluded so a retry is possible.
    assert.match(
      migration,
      /WHERE "payments"\."provider_payment_id" IS NOT NULL/,
    );
    assert.match(migration, /WHERE "payments"\."status" <> 'failed'/);
  });

  it("was added, not rewritten into the migrations that created the tables", () => {
    const files = readdirSync(join(ROOT, "drizzle"))
      .filter((name) => name.endsWith(".sql"))
      .sort();

    assert.ok(
      files.length >= 15,
      "at least fifteen migrations, with 0014 preserved at index 14",
    );
    assert.equal(files[12], "0012_silly_omega_sentinel.sql");
    assert.equal(files[13], "0013_good_shockwave.sql");
    assert.equal(files[14], "0014_awesome_surge.sql");

    // 0006 still creates the column as it was originally created. A regenerated history would have
    // "fixed" it here, and a migration that has already been applied somewhere cannot be edited.
    const six = read("drizzle/0006_faithful_jackal.sql");

    assert.match(six, /"provider_payment_id" text NOT NULL,/);
    assert.match(
      six,
      /CONSTRAINT "payments_provider_reference_unique" UNIQUE\("provider","provider_payment_id"\)/,
    );
    assert.ok(!six.includes("provider_order_id"));
    assert.ok(!six.includes("refund_required"));
    assert.ok(!six.includes("provider_refund_id"));

    const seven = read("drizzle/0007_omniscient_rhodey.sql");

    assert.ok(!seven.includes("outcome"));
    assert.ok(!seven.includes("booking_id"));

    // Only 0012 introduces refund_required and 0014 indexes/constrains it; the three refund ledger
    // columns belong exclusively to 0014.
    assert.deepEqual(
      files.filter((name) =>
        read(join("drizzle", name)).includes("refund_required"),
      ),
      ["0012_silly_omega_sentinel.sql", "0014_awesome_surge.sql"],
    );
    for (const refundColumn of [
      "provider_refund_id",
      "refund_claimed_at",
      "refund_attempt",
    ]) {
      assert.deepEqual(
        files.filter((name) =>
          read(join("drizzle", name)).includes(refundColumn),
        ),
        ["0014_awesome_surge.sql"],
        refundColumn,
      );
    }
  });

  it("adds the refund ledger columns, indexes and invariants in 0014 alone", () => {
    const migration = read(REFUND_MIGRATION);
    const statements = migration
      .split("--> statement-breakpoint")
      .map((statement) => statement.trim())
      .filter((statement) => statement.length > 0);

    assert.equal(statements.length, 7);

    for (const expected of [
      'ALTER TABLE "payments" ADD COLUMN "provider_refund_id" text;',
      'ALTER TABLE "payments" ADD COLUMN "refund_claimed_at" timestamp with time zone;',
      'ALTER TABLE "payments" ADD COLUMN "refund_attempt" integer DEFAULT 1 NOT NULL;',
      'CREATE UNIQUE INDEX "payments_provider_refund_unique"',
      'CREATE INDEX "payments_refund_sweep_idx"',
      'ADD CONSTRAINT "payments_refund_attempt_positive"',
      'ADD CONSTRAINT "payments_refund_reference_invariant"',
    ]) {
      assert.ok(migration.includes(expected), `missing: ${expected}`);
    }
  });

