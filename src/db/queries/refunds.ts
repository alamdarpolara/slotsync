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
