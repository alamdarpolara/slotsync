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
