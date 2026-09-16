import { and, eq, sql } from "drizzle-orm";

import { getDb, type DbExecutor } from "@/db";
import { classifyWriteError } from "@/db/errors";
import { bookings, payments, webhookEvents } from "@/db/schema";

export type WebhookEventInput = {
  provider: (typeof payments.$inferSelect)["provider"];
  eventId: string;
  eventType: string;
};

export type ConfirmationEvent = WebhookEventInput & {
  orderId: string;
  paymentId: string;
  amount: number;
  currency: string;
};

export type RefundWebhookEvent = WebhookEventInput & {
  kind: "refunded" | "refund_failed";
  paymentId: string;
  refundId: string;
  amount: number;
  currency: string;
};

export type LockedPayment = Pick<
  typeof payments.$inferSelect,
  | "id"
  | "bookingId"
  | "provider"
  | "providerOrderId"
  | "providerPaymentId"
  | "providerRefundId"
  | "refundRequired"
  | "amount"
  | "currency"
  | "status"
>;

export async function insertWebhookEvent(
  event: WebhookEventInput,
  executor: DbExecutor = getDb(),
) {
  const [row] = await executor
    .insert(webhookEvents)
    .values({
      provider: event.provider,
      providerEventId: event.eventId,
      eventType: event.eventType,
      outcome: "ignored",
    })
    .returning();

  return row;
}

export async function lockPaymentByOrder(
  provider: ConfirmationEvent["provider"],
  orderId: string,
  executor: DbExecutor = getDb(),
): Promise<LockedPayment | undefined> {
  const [row] = await executor
    .select({
      id: payments.id,
      bookingId: payments.bookingId,
      provider: payments.provider,
      providerOrderId: payments.providerOrderId,
      providerPaymentId: payments.providerPaymentId,
      providerRefundId: payments.providerRefundId,
      refundRequired: payments.refundRequired,
      amount: payments.amount,
      currency: payments.currency,
      status: payments.status,
    })
    .from(payments)
    .where(
      and(
        eq(payments.provider, provider),
        eq(payments.providerOrderId, orderId),
      ),
    )
    .for("update", { of: payments });

  return row;
}

export async function lockPaymentByPaymentId(
  provider: RefundWebhookEvent["provider"],
  providerPaymentId: string,
  executor: DbExecutor = getDb(),
): Promise<LockedPayment | undefined> {
  const [row] = await executor
    .select({
      id: payments.id,
      bookingId: payments.bookingId,
      provider: payments.provider,
      providerOrderId: payments.providerOrderId,
      providerPaymentId: payments.providerPaymentId,
      providerRefundId: payments.providerRefundId,
      refundRequired: payments.refundRequired,
      amount: payments.amount,
      currency: payments.currency,
      status: payments.status,
    })
    .from(payments)
    .where(
      and(
        eq(payments.provider, provider),
        eq(payments.providerPaymentId, providerPaymentId),
      ),
    )
    .for("update", { of: payments });

  return row;
}

export async function updateWebhookEvent(
  eventId: string,
  values: {
    outcome: string;
    refusal?: string | null;
    bookingId?: string | null;
    processedAt: Date;
  },
  executor: DbExecutor = getDb(),
): Promise<void> {
  await executor
    .update(webhookEvents)
    .set(values)
    .where(eq(webhookEvents.id, eventId));
}

export async function confirmPendingBooking(
  bookingId: string,
  executor: DbExecutor = getDb(),
): Promise<{ id: string; startsAt: Date } | undefined> {
  const [row] = await executor
    .update(bookings)
    .set({ status: "confirmed", holdExpiresAt: null })
    .where(and(eq(bookings.id, bookingId), eq(bookings.status, "pending")))
    .returning({ id: bookings.id, startsAt: bookings.startsAt });

  return row;
}

export async function readBookingStatus(
  bookingId: string,
  executor: DbExecutor = getDb(),
): Promise<(typeof bookings.$inferSelect)["status"] | undefined> {
  const [row] = await executor
    .select({ status: bookings.status })
    .from(bookings)
    .where(eq(bookings.id, bookingId));

  return row?.status;
}

export async function capturePayment(
  paymentId: string,
  providerPaymentId: string,
  refundRequired: boolean,
  executor: DbExecutor = getDb(),
): Promise<void> {
  await executor
    .update(payments)
    .set({
      status: "captured",
      providerPaymentId,
      refundRequired,
      attentionFlaggedAt: null,
      attentionReason: null,
    })
    .where(eq(payments.id, paymentId));
}

export async function cancelBookingIfConfirmed(
  bookingId: string,
  now: Date,
  executor: DbExecutor = getDb(),
): Promise<void> {
  await executor
    .update(bookings)
    .set({ status: "cancelled", holdExpiresAt: null, updatedAt: now })
    .where(and(eq(bookings.id, bookingId), eq(bookings.status, "confirmed")));
}

export async function settlePaymentFromWebhook(
  paymentId: string,
  providerRefundId: string,
  now: Date,
  executor: DbExecutor = getDb(),
): Promise<void> {
  try {
    await executor
      .update(payments)
      .set({
        status: "refunded",
        refundRequired: false,
        providerRefundId,
        refundClaimedAt: null,
        updatedAt: now,
      })
      .where(eq(payments.id, paymentId));
  } catch (error) {
    throw classifyWriteError(error);
  }
}

export async function rearmRefundAfterWebhookFailure(
  paymentId: string,
  now: Date,
  executor: DbExecutor = getDb(),
): Promise<void> {
  await executor
    .update(payments)
    .set({
      status: "captured",
      refundRequired: true,
      providerRefundId: null,
      refundClaimedAt: null,
      refundAttempt: sql`${payments.refundAttempt} + 1`,
      updatedAt: now,
    })
    .where(eq(payments.id, paymentId));
}
