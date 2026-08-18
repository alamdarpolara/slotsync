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

  it("relaxes one column in a file of its own, and rewrites no history to do it", () => {
    const migration = read(ORDER_ID_MIGRATION);
    const statements = migration
      .split("--> statement-breakpoint")
      .map((statement) => statement.trim())
      .filter((statement) => statement.length > 0);

    // One statement, and the one that was approved: drop the NOT NULL. Nothing beside it — no index
    // rebuilt, no constraint renamed, no seventh change riding along with a sixth.
    assert.deepEqual(statements, [
      'ALTER TABLE "payments" ALTER COLUMN "provider_order_id" DROP NOT NULL;',
    ]);

    // 0012 still adds the column as NOT NULL, because a migration that has already been applied
    // somewhere cannot be edited: the relaxation is a new statement in a new file, and a database
    // replaying all fourteen arrives at the same shape as one that was migrated step by step.
    assert.match(
      read(MIGRATION),
      /ALTER TABLE "payments" ADD COLUMN "provider_order_id" text NOT NULL;/,
    );

    // And the unique constraint on the column is untouched, because it never needed touching: nulls
    // do not conflict in a PostgreSQL unique index, so every reference that exists is still unique
    // per provider and the rows that have none yet are simply outside what it governs.
    assert.ok(!migration.includes("payments_provider_order_unique"));
    assert.match(
      read(MIGRATION),
      /ADD CONSTRAINT "payments_provider_order_unique" UNIQUE\("provider","provider_order_id"\);/,
    );
  });

  it("is what the live database actually has", async () => {
    const indexes = await db.execute(
      sql`SELECT indexname, indexdef FROM pg_indexes
          WHERE tablename IN ('payments', 'webhook_events')
          ORDER BY indexname`,
    );
    const byName = Object.fromEntries(
      indexes.rows.map((row) => [row.indexname, row.indexdef]),
    );

    // The payments indexes across 0012 and 0014, with the predicate each one carries. A unique
    // constraint shows up here too, which is how the pair below is checked as a pair.
    assert.match(
      byName.payments_booking_live_unique,
      /^CREATE UNIQUE INDEX payments_booking_live_unique ON .* USING btree \(booking_id\) WHERE \(status <> 'failed'::payment_status\)$/,
      byName.payments_booking_live_unique,
    );
    assert.match(
      byName.payments_provider_reference_unique,
      /UNIQUE INDEX .* \(provider, provider_payment_id\) WHERE \(provider_payment_id IS NOT NULL\)$/,
      byName.payments_provider_reference_unique,
    );
    assert.match(
      byName.payments_provider_refund_unique,
      /UNIQUE INDEX .* \(provider, provider_refund_id\) WHERE \(provider_refund_id IS NOT NULL\)$/,
      byName.payments_provider_refund_unique,
    );
    assert.match(
      byName.payments_refund_sweep_idx,
      /^CREATE INDEX payments_refund_sweep_idx ON .* USING btree \(updated_at\) WHERE \(\(status = 'captured'::payment_status\) AND \(refund_required = true\)\)$/,
      byName.payments_refund_sweep_idx,
    );
    assert.match(
      byName.payments_stuck_created_sweep_idx,
      /^CREATE INDEX payments_stuck_created_sweep_idx ON .* USING btree \(created_at\) WHERE \(\(status = 'created'::payment_status\) AND \(attention_flagged_at IS NULL\)\)$/,
      byName.payments_stuck_created_sweep_idx,
    );
    assert.match(
      byName.payments_provider_order_unique,
      /^CREATE UNIQUE INDEX payments_provider_order_unique ON public\.payments USING btree \(provider, provider_order_id\)$/,
      byName.payments_provider_order_unique,
    );

    // The index deliberately NOT added: booking_id on webhook_events is a foreign key and nothing
    // more, because no path reads that table by booking. Asserted so that adding it is a decision
    // somebody takes rather than a thing that appears.
    assert.equal(byName.webhook_events_booking_id_idx, undefined);

    const columns = await db.execute(
      sql`SELECT table_name, column_name, is_nullable, column_default
          FROM information_schema.columns
          WHERE (table_name = 'payments' AND column_name IN
                   ('provider_order_id', 'provider_payment_id', 'provider_refund_id',
                    'refund_required', 'refund_claimed_at', 'refund_attempt'))
             OR (table_name = 'webhook_events' AND column_name IN
                   ('outcome', 'refusal', 'booking_id'))
          ORDER BY table_name, column_name`,
    );
    const shape = Object.fromEntries(
      columns.rows.map((row) => [
        `${row.table_name}.${row.column_name}`,
        [row.is_nullable, row.column_default],
      ]),
    );

    assert.deepEqual(shape, {
      // Nullable since 0013: null says "claimed, no order made yet", which is the true state of a
      // row committed before the provider was asked. A value no provider issued would say something
      // false in a money table, and a crash between the claim and the answer would leave it there.
      "payments.provider_order_id": ["YES", null],
      "payments.provider_payment_id": ["YES", null],
      "payments.provider_refund_id": ["YES", null],
      "payments.refund_attempt": ["NO", "1"],
      "payments.refund_claimed_at": ["YES", null],
      "payments.refund_required": ["NO", "false"],
      "webhook_events.booking_id": ["YES", null],
      "webhook_events.outcome": ["NO", null],
      "webhook_events.refusal": ["YES", null],
    });

    // The check constraints, read back from the database that enforces them.
    const checks = await db.execute(
      sql`SELECT conname, pg_get_constraintdef(oid) AS definition
          FROM pg_constraint
          WHERE conrelid = 'payments'::regclass AND contype = 'c'
          ORDER BY conname`,
    );

    assert.deepEqual(
      checks.rows.map((row) => row.conname),
      [
        "payments_amount_positive",
        "payments_attention_invariant",
        "payments_refund_attempt_positive",
        "payments_refund_only_when_captured",
        "payments_refund_reference_invariant",
      ],
    );
    assert.match(
      checks.rows[1].definition,
      /attention_flagged_at/,
      checks.rows[1].definition,
    );
    assert.match(
      checks.rows[2].definition,
      /CHECK \(\(refund_attempt >= 1\)\)/,
      checks.rows[2].definition,
    );
    assert.match(
      checks.rows[3].definition,
      /CHECK \(\(\(refund_required = false\) OR \(status = 'captured'::payment_status\)\)\)/,
      checks.rows[3].definition,
    );
    assert.match(
      checks.rows[4].definition,
      /provider_refund_id/,
      checks.rows[4].definition,
    );
  });
});

describe("one live payment row per booking", () => {
  it("refuses a second one, and the refusal names the constraint", async () => {
    await clearLedger();

    const first = await insertRow(schema.payments, paymentFor(observed.one.id));

    assert.ok(first.row, "the first order is written");
    assert.equal(first.row.status, "created");

    const second = await insertRow(
      schema.payments,
      paymentFor(observed.one.id, { providerOrderId: "order_probe_two" }),
    );

    assert.equal(second.code, "23505", "a unique violation, not a check");
    assert.equal(second.constraint, "payments_booking_live_unique");
    assert.ok(second.error, "and it is an error, so the caller cannot miss it");

    // The classifier is what turns that into something a service can answer with, and it matches on
    // the name rather than the SQLSTATE because 23505 arrives for four other constraints here.
    const classified = classifyWriteError(second.error);

    assert.ok(classified instanceof DbConflictError);
    assert.equal(classified.constraint, "payments_booking_live_unique");
    assert.equal(classified.sqlState, "23505");

    const rows = await db.select().from(schema.payments);

    assert.equal(rows.length, 1, "the loser wrote nothing");
  });

  it("lets a failed attempt sit beside the retry that follows it", async () => {
    await clearLedger();

    const declined = await insertRow(
      schema.payments,
      paymentFor(observed.one.id, {
        providerOrderId: "order_probe_declined",
        status: "failed",
      }),
    );

    assert.ok(declined.row, "a failed attempt is recorded rather than dropped");

    const retry = await insertRow(
      schema.payments,
      paymentFor(observed.one.id, { providerOrderId: "order_probe_retry" }),
    );

    assert.ok(
      retry.row,
      "a customer whose card was declined can try again on the same booking",
    );

    // Two failures for one booking are both allowed too: the predicate excludes every failed row, so
    // a second decline does not become a unique violation and read like a double click.
    const secondDecline = await insertRow(
      schema.payments,
      paymentFor(observed.one.id, {
        providerOrderId: "order_probe_declined_again",
        status: "failed",
      }),
    );

    assert.ok(secondDecline.row);

    const rows = await db.select().from(schema.payments);

    assert.equal(rows.length, 3);
  });

  it("counts a captured row as live, so the whole lifecycle is covered", async () => {
    await clearLedger();

    const paid = await insertRow(
      schema.payments,
      paymentFor(observed.two.id, {
        providerOrderId: "order_probe_paid",
        status: "captured",
        providerPaymentId: "pay_probe_paid",
      }),
    );

    assert.ok(paid.row);

    // The same booking, a fresh order reference, still refused: what the index excludes is `failed`
    // and only `failed`, not "anything that is no longer created".
    const after = await insertRow(
      schema.payments,
      paymentFor(observed.two.id, { providerOrderId: "order_probe_after" }),
    );

    assert.equal(after.code, "23505");
    assert.equal(after.constraint, "payments_booking_live_unique");
  });
});

describe("the refund flag", () => {
  it("refuses a row that owes a refund it never collected", async () => {
    await clearLedger();

    for (const status of ["created", "failed", "refunded"]) {
      const attempt = await insertRow(
        schema.payments,
        paymentFor(observed.one.id, {
          providerOrderId: `order_probe_${status}`,
          status,
          refundRequired: true,
        }),
      );

      assert.equal(
        attempt.code,
        "23514",
        `${status}: a check violation, not a unique one`,
      );
      assert.equal(
        attempt.constraint,
        "payments_refund_only_when_captured",
        status,
      );
    }

    const rows = await db.select().from(schema.payments);

    assert.equal(rows.length, 0, "none of the three was written");
  });

  it("accepts the flag on a captured row, and defaults it to false without one", async () => {
    await clearLedger();

    // The late-payment shape: money arrived after the hold had ended, so the row says both.
    const late = await insertRow(
      schema.payments,
      paymentFor(observed.one.id, {
        providerOrderId: "order_probe_late",
        status: "captured",
        providerPaymentId: "pay_probe_late",
        refundRequired: true,
      }),
    );

    assert.ok(late.row);
    assert.equal(late.row.refundRequired, true);

    const ordinary = await insertRow(
      schema.payments,
      paymentFor(observed.two.id, {
        providerOrderId: "order_probe_ordinary",
        status: "created",
      }),
    );

    assert.ok(ordinary.row);
    assert.equal(
      ordinary.row.refundRequired,
      false,
      "a row written without the flag owes nothing, so no caller has to remember it",
    );
  });

  it("means the refund that eventually happens has to clear the flag", async () => {
    await clearLedger();

    const late = await insertRow(
      schema.payments,
      paymentFor(observed.one.id, {
        providerOrderId: "order_probe_clearing",
        status: "captured",
        providerPaymentId: "pay_probe_clearing",
        refundRequired: true,
      }),
    );

    assert.ok(late.row);

    // `refunded` is not `captured`, so the check forbids the flag surviving the refund. That is a
    // consequence of approving the flag as a boolean beside the status rather than as a fifth status
    // member, and it is a rule for whoever performs refunds: the same statement that moves the row to
    // `refunded` has to clear `refund_required`, or the database refuses the write.
    const keeping = await db
      .update(schema.payments)
      .set({ status: "refunded" })
      .where(sql`${schema.payments.id} = ${late.row.id}`)
      .catch((error) => driverOf(error));

    assert.equal(
      keeping.code,
      "23514",
      "the flag cannot survive into refunded",
    );
    assert.equal(keeping.constraint, "payments_refund_only_when_captured");

    // Clearing the flag without recording the provider's refund reference is refused as well, so a
    // row cannot claim `refunded` with no proof of which provider refund settled it.
    const withoutRefundId = await db
      .update(schema.payments)
      .set({ status: "refunded", refundRequired: false })
      .where(sql`${schema.payments.id} = ${late.row.id}`)
      .catch((error) => driverOf(error));

    assert.equal(withoutRefundId.code, "23514");
    assert.equal(
      withoutRefundId.constraint,
      "payments_refund_reference_invariant",
    );

    const [cleared] = await db
      .update(schema.payments)
      .set({
        status: "refunded",
        refundRequired: false,
        providerRefundId: "rfnd_probe_clearing",
      })
      .where(sql`${schema.payments.id} = ${late.row.id}`)
      .returning();

    assert.equal(cleared.status, "refunded");
    assert.equal(cleared.refundRequired, false);
    assert.equal(cleared.providerRefundId, "rfnd_probe_clearing");
  });

  it("enforces the refund reference, claim lease and attempt invariants across every state", async () => {
    await clearLedger();

    // Attempt counter must be >= 1.
    for (const badAttempt of [0, -1]) {
      const bad = await insertRow(
        schema.payments,
        paymentFor(observed.one.id, {
          providerOrderId: `order_bad_attempt_${badAttempt}`,
          refundAttempt: badAttempt,
        }),
      );

      assert.equal(bad.code, "23514");
      assert.equal(bad.constraint, "payments_refund_attempt_positive");
    }

    // `provider_refund_id` is forbidden on created, failed, and confirmed-captured rows, and on a
    // row that has no `provider_payment_id`.
    for (const [label, fields] of [
      [
        "created with refund id",
        { status: "created", providerRefundId: "rfnd_bad_created" },
      ],
      [
        "failed with refund id",
        { status: "failed", providerRefundId: "rfnd_bad_failed" },
      ],
      [
        "captured without refund_required",
        {
          status: "captured",
          providerPaymentId: "pay_ok",
          refundRequired: false,
          providerRefundId: "rfnd_bad_confirmed",
        },
      ],
      [
        "captured refund_required without payment id",
        {
          status: "captured",
          providerPaymentId: null,
          refundRequired: true,
          providerRefundId: "rfnd_no_pay",
        },
      ],
      [
        "refunded without payment id",
        {
          status: "refunded",
          providerPaymentId: null,
          refundRequired: false,
          providerRefundId: "rfnd_orphan",
        },
      ],
      [
        "claim lease on non-refundable row",
        {
          status: "captured",
          providerPaymentId: "pay_ok",
          refundRequired: false,
          refundClaimedAt: new Date("2027-06-15T06:05:00.000Z"),
        },
      ],
      [
        "claim lease while refund id already recorded as pending",
        {
          status: "captured",
          providerPaymentId: "pay_ok",
          refundRequired: true,
          providerRefundId: "rfnd_pending",
          refundClaimedAt: new Date("2027-06-15T06:05:00.000Z"),
        },
      ],
    ]) {
      const rejected = await insertRow(
        schema.payments,
        paymentFor(observed.one.id, {
          providerOrderId: "order_invariant_probe",
          ...fields,
        }),
      );

      assert.equal(rejected.code, "23514", label);
      assert.equal(
        rejected.constraint,
        "payments_refund_reference_invariant",
        label,
      );
    }

    // Valid lifecycle: claimed -> pending at provider -> settled -> async bounce back to retryable.
    const claimed = await insertRow(
      schema.payments,
      paymentFor(observed.one.id, {
        providerOrderId: "order_lifecycle",
        status: "captured",
        providerPaymentId: "pay_lifecycle",
        refundRequired: true,
        refundClaimedAt: new Date("2027-06-15T06:05:00.000Z"),
      }),
    );

    assert.ok(claimed.row);
    assert.equal(claimed.row.refundAttempt, 1);

    const [pending] = await db
      .update(schema.payments)
      .set({ providerRefundId: "rfnd_lifecycle", refundClaimedAt: null })
      .where(eq(schema.payments.id, claimed.row.id))
      .returning();

    assert.equal(pending.status, "captured");
    assert.equal(pending.refundRequired, true);
    assert.equal(pending.providerRefundId, "rfnd_lifecycle");

    const [settled] = await db
      .update(schema.payments)
      .set({ status: "refunded", refundRequired: false })
      .where(eq(schema.payments.id, claimed.row.id))
      .returning();

    assert.equal(settled.status, "refunded");
    assert.equal(settled.refundRequired, false);

    // Async bounce (e.g. Stripe ACH `refund.failed` days later): moves cleanly back to `captured` +
    // `refund_required = true`, clears `provider_refund_id`, and increments `refund_attempt`.
    const [bounced] = await db
      .update(schema.payments)
      .set({
        status: "captured",
        refundRequired: true,
        providerRefundId: null,
        refundAttempt: 2,
      })
      .where(eq(schema.payments.id, claimed.row.id))
      .returning();

    assert.equal(bounced.status, "captured");
    assert.equal(bounced.refundRequired, true);
    assert.equal(bounced.providerRefundId, null);
    assert.equal(bounced.refundAttempt, 2);
  });
});

describe("two provider identifiers", () => {
  it("holds an order that has no payment yet, and two nulls do not collide", async () => {
    await clearLedger();

    const one = await insertRow(
      schema.payments,
      paymentFor(observed.one.id, { providerOrderId: "order_probe_null_a" }),
    );
    const two = await insertRow(
      schema.payments,
      paymentFor(observed.two.id, { providerOrderId: "order_probe_null_b" }),
    );

    assert.ok(
      one.row,
      "an unpaid order is a row, which is the whole point of the split",
    );
    assert.ok(two.row);
    assert.equal(one.row.providerPaymentId, null);
    assert.equal(two.row.providerPaymentId, null);
  });

  it("holds a claim that has no order yet, and two nulls do not collide", async () => {
    await clearLedger();

    // This is the row Prompt 29's first transaction writes: the booking is claimed, the three customer
    // details are stored, and the provider has not been asked yet because the call happens after the
    // commit. Before 0013 there was nowhere to put that state.
    const one = await insertRow(
      schema.payments,
      paymentFor(observed.one.id, { providerOrderId: null }),
    );
    const two = await insertRow(
      schema.payments,
      paymentFor(observed.two.id, { providerOrderId: null }),
    );

    assert.ok(
      one.row,
      one.error?.message ?? "a claim with no order yet is a row",
    );
    assert.ok(
      two.row,
      two.error?.message ?? "and two of them, for two bookings, do not collide",
    );
    assert.equal(one.row.providerOrderId, null);
    assert.equal(two.row.providerOrderId, null);

    // Still one live row per booking, which is the claim's actual guarantee and does not depend on the
    // order reference at all: a second row for the *same* booking is refused while both are null.
    const again = await insertRow(
      schema.payments,
      paymentFor(observed.one.id, { providerOrderId: null }),
    );

    assert.ok(
      again.error,
      "the idempotency claim is the booking, not the order reference",
    );
    assert.equal(again.constraint, "payments_booking_live_unique");

    // And writing the reference back later is an ordinary update, which is what the second short
    // transaction does once the provider has answered.
    const [written] = await db
      .update(schema.payments)
      .set({ providerOrderId: "order_probe_written_back" })
      .where(
        and(
          eq(schema.payments.id, one.row.id),
          isNull(schema.payments.providerOrderId),
        ),
      )
      .returning();

    assert.equal(written.providerOrderId, "order_probe_written_back");
  });

  it("still refuses one provider's payment reference on two rows", async () => {
    await clearLedger();

    const first = await insertRow(
      schema.payments,
      paymentFor(observed.one.id, {
        providerOrderId: "order_probe_reference",
        status: "captured",
        providerPaymentId: "pay_probe_shared",
      }),
    );

    assert.ok(first.row);

    // The index is partial, and a partial index is easy to read as a weakened one: it excludes the
    // nulls it does not govern and still governs everything else exactly as the constraint it
    // replaced did.
    const duplicate = await insertRow(
      schema.payments,
      paymentFor(observed.two.id, {
        providerOrderId: "order_probe_reference_other",
        status: "captured",
        providerPaymentId: "pay_probe_shared",
      }),
    );

    assert.equal(duplicate.code, "23505");
    assert.equal(duplicate.constraint, "payments_provider_reference_unique");

    // The same reference under the other provider is a different pair, so it is accepted: the
    // uniqueness is per provider, as it always was.
    const otherProvider = await insertRow(
      schema.payments,
      paymentFor(observed.two.id, {
        providerOrderId: "order_probe_reference_stripe",
        provider: "stripe",
        status: "captured",
        providerPaymentId: "pay_probe_shared",
      }),
    );

    assert.ok(otherProvider.row);
  });

  it("refuses the same order reference twice for one provider", async () => {
    await clearLedger();

    const first = await insertRow(
      schema.payments,
      paymentFor(observed.one.id, { providerOrderId: "order_probe_same" }),
    );

    assert.ok(first.row);

    // A different booking, so this is not the one-live-row rule firing: two bookings cannot share one
    // order at a provider, and it is the order reference that says so.
    const again = await insertRow(
      schema.payments,
      paymentFor(observed.two.id, { providerOrderId: "order_probe_same" }),
    );

    assert.equal(again.code, "23505");
    assert.equal(again.constraint, "payments_provider_order_unique");

    const classified = classifyWriteError(again.error);

    assert.ok(classified instanceof DbConflictError);
    assert.equal(classified.constraint, "payments_provider_order_unique");

    const otherProvider = await insertRow(
      schema.payments,
      paymentFor(observed.two.id, {
        provider: "stripe",
        providerOrderId: "order_probe_same",
      }),
    );

    assert.ok(
      otherProvider.row,
      "the same reference under the other provider is a different pair",
    );
  });

  it("refuses one provider's refund reference on two rows, while two nulls or two providers do not collide", async () => {
    await clearLedger();

    const first = await insertRow(
      schema.payments,
      paymentFor(observed.one.id, {
        providerOrderId: "order_refund_unique_a",
        status: "refunded",
        providerPaymentId: "pay_refund_unique_a",
        providerRefundId: "rfnd_shared_id",
        refundRequired: false,
      }),
    );

    assert.ok(first.row);

    const duplicate = await insertRow(
      schema.payments,
      paymentFor(observed.two.id, {
        providerOrderId: "order_refund_unique_b",
        status: "refunded",
        providerPaymentId: "pay_refund_unique_b",
        providerRefundId: "rfnd_shared_id",
        refundRequired: false,
      }),
    );

    assert.equal(duplicate.code, "23505");
    assert.equal(duplicate.constraint, "payments_provider_refund_unique");

    const otherProvider = await insertRow(
      schema.payments,
      paymentFor(observed.two.id, {
        provider: "stripe",
        providerOrderId: "order_refund_unique_stripe",
        status: "refunded",
        providerPaymentId: "pi_refund_unique_stripe",
        providerRefundId: "rfnd_shared_id",
        refundRequired: false,
      }),
    );

    assert.ok(otherProvider.row);
  });

  it("leaves the payment and refund reference conflicts unclassified, so they stay loud", () => {
    // Deliberately absent from ConflictConstraint: neither can fire unless a provider handed the
    // same payment or refund reference to two different orders, which no customer can be told
    // anything useful about and no caller should recover from.
    for (const unclassified of [
      "payments_provider_reference_unique",
      "payments_provider_refund_unique",
    ]) {
      const error = { code: "23505", constraint: unclassified };

      assert.equal(classifyWriteError(error), error, unclassified);
      assert.ok(
        !(classifyWriteError(error) instanceof DbConflictError),
        unclassified,
      );
    }

    for (const constraint of [
      "payments_booking_live_unique",
      "payments_provider_order_unique",
    ]) {
      const classified = classifyWriteError({ code: "23505", constraint });

      assert.ok(classified instanceof DbConflictError, constraint);
      assert.equal(classified.constraint, constraint);
    }
  });
});

describe("the webhook event row", () => {
  it("requires an outcome, and can point at no booking at all", async () => {
    await clearLedger();

    // A verified delivery for an order this application never made: acknowledged, dropped, and it
    // writes no row anywhere else. This is the row that says so.
    const unknown = await insertRow(
      schema.webhookEvents,
      webhookFor({
        providerEventId: "event_probe_unknown",
        outcome: "ignored",
      }),
    );

    assert.ok(unknown.row);
    assert.equal(unknown.row.bookingId, null);
    assert.equal(unknown.row.refusal, null);

    // A mismatch on a known payment: recorded, refused, and the reason survives the request.
    const refused = await insertRow(
      schema.webhookEvents,
      webhookFor({
        providerEventId: "event_probe_refused",
        outcome: "refused",
        refusal: "the amount did not match the order",
        bookingId: observed.one.id,
      }),
    );

    assert.ok(refused.row);
    assert.equal(refused.row.bookingId, observed.one.id);

    const confirmed = await insertRow(
      schema.webhookEvents,
      webhookFor({
        providerEventId: "event_probe_confirmed",
        bookingId: observed.two.id,
      }),
    );

    assert.ok(confirmed.row);
    assert.equal(confirmed.row.outcome, "confirmed");

    // Without an outcome there is nothing to audit, which is the gap this column closes.
    const missing = await insertRow(schema.webhookEvents, {
      provider: "stripe",
      providerEventId: "event_probe_no_outcome",
      eventType: "checkout.session.completed",
    });

    assert.equal(missing.code, "23502", "outcome is NOT NULL");
    assert.match(missing.constraint ?? "", /^$/);
  });

  it("refuses a booking that is not there, and a delivery it has already seen", async () => {
    await clearLedger();

    const orphan = await insertRow(
      schema.webhookEvents,
      webhookFor({
        providerEventId: "event_probe_orphan",
        bookingId: "00000000-0000-4000-8000-000000000000",
      }),
    );

    assert.equal(
      orphan.code,
      "23503",
      "the reference is a foreign key, not a copy",
    );
    assert.equal(orphan.constraint, "webhook_events_booking_id_bookings_id_fk");

    const first = await insertRow(
      schema.webhookEvents,
      webhookFor({ providerEventId: "event_probe_replay" }),
    );

    assert.ok(first.row);

    // The idempotency key that already existed, asserted here because everything this prompt adds
    // leans on it: a replay collides before any comparison is made.
    const replay = await insertRow(
      schema.webhookEvents,
      webhookFor({ providerEventId: "event_probe_replay" }),
    );

    assert.equal(replay.code, "23505");
    assert.equal(replay.constraint, "webhook_events_provider_event_unique");

    // The same event id under the other provider is a different pair, which is why the key is a pair
    // at all: Razorpay and Stripe ids are not drawn from one namespace.
    const otherProvider = await insertRow(
      schema.webhookEvents,
      webhookFor({ provider: "stripe", providerEventId: "event_probe_replay" }),
    );

    assert.ok(otherProvider.row);

    const rows = await db.select().from(schema.webhookEvents);

    assert.equal(rows.length, 2, "the replay wrote nothing");
  });
});
