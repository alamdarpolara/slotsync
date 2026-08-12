import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { bookings } from "./bookings";
import { id, timestamps } from "./helpers";

export const paymentProvider = pgEnum("payment_provider", [
  "razorpay",
  "stripe",
]);

// created: no money yet; captured: Razorpay captured / Stripe succeeded; failed; refunded later.
export const paymentStatus = pgEnum("payment_status", [
  "created",
  "captured",
  "failed",
  "refunded",
]);

export const payments = pgTable(
  "payments",
  {
    id: id(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id),
    provider: paymentProvider("provider").notNull(),
    // The provider's order reference, and null until one exists. It is written back after the
    // provider answers, in a second short transaction, because the row that claims a booking is
    // committed first and the provider is called after that commit — a network call held inside a
    // row lock is how a connection pool gets exhausted by one slow provider. So at the moment the
    // claim is made there is nothing to put here, and null says exactly that: this booking is
    // claimed and no order has been made for it yet. A value no provider issued would say something
    // false in a money table, and a crash between the claim and the answer would leave it there.
    // This is still the column a verified webhook is matched on — a row whose order id is null
    // simply cannot be matched, which is correct, because there is no order at the provider for a
    // delivery to be about. Uniqueness per provider still holds for every reference that exists:
    // nulls never conflict in a PostgreSQL unique index, the same reasoning
    // `payments_provider_reference_unique` records below, and one live row per booking is
    // `payments_booking_live_unique`'s job rather than this column's.
    providerOrderId: text("provider_order_id"),
    // Nullable until the provider reports a payment, and the partial unique index below is what
    // keeps one provider's payment reference from landing on two rows. Nulls never conflict in a
    // unique index in PostgreSQL, so two unpaid order rows for different bookings are both fine.
    providerPaymentId: text("provider_payment_id"),
    // The provider's refund reference (`rfnd_…` on Razorpay, `re_…` on Stripe), null until a refund
    // has been accepted by the provider. While `status = 'captured'` and `refund_required = true`, a
    // non-null value here says the provider accepted the refund as `pending` and we are waiting for
    // its webhook rather than re-posting a second refund; once settled, `status` becomes `refunded`
    // and `refund_required` is cleared in the same write.
    providerRefundId: text("provider_refund_id"),
    // Smallest currency unit (paise, cents); never a float.
    amount: integer("amount").notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    status: paymentStatus("status").notNull(),
    // Money arrived after the hold had already ended, or a confirmed booking was cancelled. The
    // booking is no longer live and its slot is back in the day, so this flag is how a row says both
    // "captured" and "owes a refund". `refunded` means the refund actually settled at the provider.
    // A boolean rather than a new enum value because ALTER TYPE ... ADD VALUE cannot run inside the
    // transaction block a migration is applied in, so a fifth status would make a migration
    // unreplayable.
    refundRequired: boolean("refund_required").notNull().default(false),
    // Claim-then-call lease for refund execution, matching the two-transaction discipline `orders.ts`
    // uses so a network call never sits inside `SELECT ... FOR UPDATE`. Set in one short transaction
    // before the provider is called and cleared in the second short transaction when the provider
    // answers; a crashed caller's lease expires after `REFUND_CLAIM_LEASE_SECONDS`.
    refundClaimedAt: timestamp("refund_claimed_at", {
      withTimezone: true,
      mode: "date",
    }),
    // Monotonic 1-based refund attempt counter, paired with `id` to form the deterministic
    // `${id}:${refundAttempt}` idempotency key (38–39 chars, inside Razorpay's 40-char `receipt` cap
    // and Stripe's `Idempotency-Key` cap). Preserved across network timeouts so retries replay the
    // same key, and incremented only when an attempt reaches a known terminal failure (`failed` /
    // `canceled`) so the next attempt is not refused as a duplicate of the failed one.
    refundAttempt: integer("refund_attempt").notNull().default(1),
    // Set once by `sweepStuckCreatedPayments` when a `created` row's hold has ended and its 30-minute
    // checkout window has elapsed without payment, so subsequent sweeps do not re-flag or re-log it.
    attentionFlaggedAt: timestamp("attention_flagged_at", {
      withTimezone: true,
      mode: "date",
    }),
    attentionReason: text("attention_reason"),
    ...timestamps(),
  },
  (table) => [
    check("payments_amount_positive", sql`${table.amount} > 0`),
    check(
      "payments_attention_invariant",
      sql`((${table.attentionFlaggedAt} IS NULL) = (${table.attentionReason} IS NULL)) AND (${table.attentionFlaggedAt} IS NULL OR ${table.status} = 'created')`,
    ),
    // The flag is only honest on a row that actually took money. Without this, a `created` row could
    // be marked as owing a refund that was never collected, and a sweep written against the flag
    // later would try to give back nothing.
    check(
      "payments_refund_only_when_captured",
      sql`${table.refundRequired} = false OR ${table.status} = 'captured'`,
    ),
    check("payments_refund_attempt_positive", sql`${table.refundAttempt} >= 1`),
    // Keeps `status = 'refunded'`, `provider_refund_id`, and `refund_claimed_at` mutually honest:
    //   1. a row cannot claim `refunded` without both the payment reference and the refund reference;
    //   2. `provider_refund_id` exists only on a pending refund (`captured` + `refund_required =
    //      true`) or a settled one (`refunded`), and always alongside `provider_payment_id`;
    //   3. `refund_claimed_at` exists only while an un-submitted refund (`provider_refund_id IS NULL`)
    //      on a `captured` row with `provider_payment_id` is actively in flight.
    check(
      "payments_refund_reference_invariant",
      sql`(${table.status} <> 'refunded' OR (${table.providerPaymentId} IS NOT NULL AND ${table.providerRefundId} IS NOT NULL)) AND (${table.providerRefundId} IS NULL OR (${table.providerPaymentId} IS NOT NULL AND ((${table.status} = 'captured' AND ${table.refundRequired} = true) OR ${table.status} = 'refunded'))) AND (${table.refundClaimedAt} IS NULL OR (${table.status} = 'captured' AND ${table.refundRequired} = true AND ${table.providerPaymentId} IS NOT NULL AND ${table.providerRefundId} IS NULL))`,
    ),
    // One order reference per provider. Replaces the unique constraint that used to sit on
    // (provider, provider_payment_id), which could not be satisfied by a row written before payment.
    unique("payments_provider_order_unique").on(
      table.provider,
      table.providerOrderId,
    ),
    // Still one row per provider payment reference, now partial so the unpaid rows it does not
    // govern are excluded by name rather than by a null-handling rule a reader has to recall.
    uniqueIndex("payments_provider_reference_unique")
      .on(table.provider, table.providerPaymentId)
      .where(sql`${table.providerPaymentId} IS NOT NULL`),
    // Same partial uniqueness for the provider's refund reference: one refund settles at most one
    // payment row, and rows without a refund yet do not participate. Deliberately left out of
    // `ConflictConstraint` in `src/db/errors.ts` for the same reason as `payments_provider_reference_unique`.
    uniqueIndex("payments_provider_refund_unique")
      .on(table.provider, table.providerRefundId)
      .where(sql`${table.providerRefundId} IS NOT NULL`),
    index("payments_booking_id_idx").on(table.bookingId),
    // Partial index for `sweepRequiredRefunds`, mirroring `bookings_hold_sweep_idx`: only captured
    // rows that still owe a refund are indexed, ordered oldest-first by `updated_at`.
    index("payments_refund_sweep_idx")
      .on(table.updatedAt)
      .where(
        sql`${table.status} = 'captured' AND ${table.refundRequired} = true`,
      ),
    index("payments_stuck_created_sweep_idx")
      .on(table.createdAt)
      .where(
        sql`${table.status} = 'created' AND ${table.attentionFlaggedAt} IS NULL`,
      ),
    // One live payment row per booking, which is the idempotency claim the order path makes: two
    // clicks, two requests in flight, one order. The loser collides here and is answered with the
    // order the winner made, the same recovery `bookings_hold_token_live_unique` already provides for
    // a hold. `failed` rows are excluded so a refused attempt does not block the retry that follows
    // it — a customer whose card was declined has to be able to try again on the same booking.
    //
    // It is also what makes Razorpay's `receipt` safe. That field is capped at 40 characters and must
    // be unique per merchant, and the booking id this feature sends as it is 36; a second order for
    // one booking would be refused by Razorpay for a reason that reads like a validation bug rather
    // than like a double click, so the refusal is better taken here where the cause is known.
    uniqueIndex("payments_booking_live_unique")
      .on(table.bookingId)
      .where(sql`${table.status} <> 'failed'`),
  ],
);
