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
