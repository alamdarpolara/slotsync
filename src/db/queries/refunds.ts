import { and, asc, eq, isNotNull, isNull, lte, or, sql } from "drizzle-orm";

import { getDb, type DbExecutor } from "@/db";
import { classifyWriteError } from "@/db/errors";
import { payments } from "@/db/schema";

import type { PaymentRow } from "./payments";

export async function findPaymentById(
  paymentId: string,
  executor: DbExecutor = getDb(),
): Promise<PaymentRow | undefined> {
  const [row] = await executor
    .select()
    .from(payments)
    .where(eq(payments.id, paymentId));

  return row;
}

export async function findPaymentByOrder(
  provider: PaymentRow["provider"],
  providerOrderId: string,
  executor: DbExecutor = getDb(),
): Promise<PaymentRow | undefined> {
  const [row] = await executor
    .select()
    .from(payments)
    .where(
      and(
        eq(payments.provider, provider),
        eq(payments.providerOrderId, providerOrderId),
      ),
    );

  return row;
}

export async function findRefundTargetByBooking(
  bookingId: string,
  executor: DbExecutor = getDb(),
): Promise<PaymentRow | undefined> {
  const [row] = await executor
    .select()
    .from(payments)
    .where(
      and(
        eq(payments.bookingId, bookingId),
        sql`${payments.status} <> 'failed'`,
      ),
    );

  return row;
}

// Locked before the booking row so owner cancellation and webhook reconciliation share one lock order.
export async function lockLivePaymentForBooking(
  bookingId: string,
  executor: DbExecutor = getDb(),
): Promise<PaymentRow | undefined> {
  const [row] = await executor
    .select()
    .from(payments)
    .where(
      and(
        eq(payments.bookingId, bookingId),
        sql`${payments.status} <> 'failed'`,
      ),
    )
    .for("update", { of: payments });

  return row;
}

export async function markPaymentRefundRequired(
  paymentId: string,
  now: Date,
  executor: DbExecutor = getDb(),
): Promise<PaymentRow | undefined> {
  const [row] = await executor
    .update(payments)
    .set({
      refundRequired: true,
      updatedAt: now,
    })
    .where(and(eq(payments.id, paymentId), eq(payments.status, "captured")))
    .returning();

  return row;
}

// Atomically lease one payment row for an outbound refund call without holding a lock across HTTP.
export async function claimPaymentForRefund(
  paymentId: string,
  now: Date,
  staleBefore: Date,
  executor: DbExecutor = getDb(),
): Promise<PaymentRow | undefined> {
  const [row] = await executor
    .update(payments)
    .set({
      refundClaimedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(payments.id, paymentId),
        eq(payments.status, "captured"),
        eq(payments.refundRequired, true),
        isNotNull(payments.providerPaymentId),
        isNull(payments.providerRefundId),
        or(
          isNull(payments.refundClaimedAt),
          lte(payments.refundClaimedAt, staleBefore),
        ),
      ),
    )
    .returning();

  return row;
}

export async function settleClaimedRefund(
  paymentId: string,
  providerRefundId: string,
  now: Date,
  executor: DbExecutor = getDb(),
): Promise<PaymentRow | undefined> {
  try {
    const [row] = await executor
      .update(payments)
      .set({
        status: "refunded",
        refundRequired: false,
        providerRefundId,
        refundClaimedAt: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(payments.id, paymentId),
          eq(payments.status, "captured"),
          eq(payments.refundRequired, true),
        ),
      )
      .returning();

    return row;
  } catch (error) {
    throw classifyWriteError(error);
  }
}

export async function recordPendingRefund(
  paymentId: string,
  providerRefundId: string,
  now: Date,
  executor: DbExecutor = getDb(),
): Promise<PaymentRow | undefined> {
  try {
    const [row] = await executor
      .update(payments)
      .set({
        providerRefundId,
        refundClaimedAt: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(payments.id, paymentId),
          eq(payments.status, "captured"),
          eq(payments.refundRequired, true),
          isNull(payments.providerRefundId),
        ),
      )
      .returning();

    return row;
  } catch (error) {
    throw classifyWriteError(error);
  }
}

export async function releaseRefundClaim(
  paymentId: string,
  incrementAttempt: boolean,
  now: Date,
  executor: DbExecutor = getDb(),
): Promise<PaymentRow | undefined> {
  const [row] = await executor
    .update(payments)
    .set({
      refundClaimedAt: null,
      ...(incrementAttempt
        ? { refundAttempt: sql`${payments.refundAttempt} + 1` }
        : {}),
      updatedAt: now,
    })
    .where(
      and(
        eq(payments.id, paymentId),
        eq(payments.status, "captured"),
        eq(payments.refundRequired, true),
        isNull(payments.providerRefundId),
      ),
    )
    .returning();

  return row;
}

export async function listClaimableRefundIds(
  staleBefore: Date,
  limit: number,
  executor: DbExecutor = getDb(),
): Promise<string[]> {
  const rows = await executor
    .select({ id: payments.id })
    .from(payments)
    .where(
      and(
        eq(payments.status, "captured"),
        eq(payments.refundRequired, true),
        isNotNull(payments.providerPaymentId),
        isNull(payments.providerRefundId),
        or(
          isNull(payments.refundClaimedAt),
          lte(payments.refundClaimedAt, staleBefore),
        ),
      ),
    )
    .orderBy(asc(payments.updatedAt), asc(payments.id))
    .limit(limit);

  return rows.map((row) => row.id);
}
