import { DrizzleQueryError } from "drizzle-orm";

import { getDb } from "@/db";
import {
  cancelBookingIfConfirmed,
  capturePayment,
  confirmPendingBooking,
  insertWebhookEvent,
  lockPaymentByOrder,
  lockPaymentByPaymentId,
  readBookingStatus,
  rearmRefundAfterWebhookFailure,
  settlePaymentFromWebhook,
  updateWebhookEvent,
  type ConfirmationEvent,
  type RefundWebhookEvent,
  type WebhookEventInput,
} from "@/db/queries/confirmations";
import {
  deleteUnsentRemindersForBooking,
  scheduleBookingReminders,
} from "@/db/queries/reminders";

export type ConfirmationResult =
  | { status: "confirmed" }
  | { status: "replay" }
  | {
      status: "ignored";
      reason: "unknown_order" | "already_confirmed" | "booking_ended";
    }
  | { status: "refused"; reason: "amount_mismatch" | "currency_mismatch" }
  | { status: "refund_required" };

export type RefundReconciliationResult =
  | { status: "refunded" }
  | { status: "refund_failed" }
  | { status: "replay" }
  | {
      status: "ignored";
      reason: "unknown_payment" | "already_refunded" | "stale_refund";
    }
  | {
      status: "refused";
      reason: "amount_mismatch" | "currency_mismatch" | "refund_id_mismatch";
    };

class UnknownOrder extends Error {}
class UnknownPayment extends Error {}

function isEventReplay(error: unknown): boolean {
  const driver = error instanceof DrizzleQueryError ? error.cause : error;
  const candidate = driver as
    { code?: unknown; constraint?: unknown } | undefined;

  return (
    candidate?.code === "23505" &&
    candidate.constraint === "webhook_events_provider_event_unique"
  );
}

export async function recordIgnoredEvent(
  event: WebhookEventInput,
  now = new Date(),
): Promise<"ignored" | "replay"> {
  try {
    await getDb().transaction(async (tx) => {
      const recorded = await insertWebhookEvent(event, tx);
      if (!recorded) throw new Error("Webhook event insert returned no row");
      await updateWebhookEvent(
        recorded.id,
        { outcome: "ignored", processedAt: now },
        tx,
      );
    });
    return "ignored";
  } catch (error) {
    if (isEventReplay(error)) return "replay";
    throw error;
  }
}

function normalizedCurrency(value: string): string {
  return value.trim().toLocaleUpperCase("en-US");
}

export async function confirmPayment(
  event: ConfirmationEvent,
  options: { now?: Date; beforeCommit?: () => void } = {},
): Promise<ConfirmationResult> {
  const now = options.now ?? new Date();
  const db = getDb();

  try {
    return await db.transaction(async (tx) => {
      // The idempotency row is always first. A duplicate aborts the transaction before the payment
      // lock or any state change can happen.
      const recorded = await insertWebhookEvent(event, tx);
      if (!recorded) throw new Error("Webhook event insert returned no row");

      // Lock order is event key, payment row, booking row. Different event ids serialize here.
      const payment = await lockPaymentByOrder(
        event.provider,
        event.orderId,
        tx,
      );
      if (!payment) throw new UnknownOrder();

      if (event.amount !== payment.amount) {
        await updateWebhookEvent(
          recorded.id,
          {
            outcome: "refused",
            refusal: "amount_mismatch",
            bookingId: payment.bookingId,
            processedAt: now,
          },
          tx,
        );
        return { status: "refused", reason: "amount_mismatch" };
      }

      if (
        normalizedCurrency(event.currency) !==
        normalizedCurrency(payment.currency)
      ) {
        await updateWebhookEvent(
          recorded.id,
          {
            outcome: "refused",
            refusal: "currency_mismatch",
            bookingId: payment.bookingId,
            processedAt: now,
          },
          tx,
        );
        return { status: "refused", reason: "currency_mismatch" };
      }

      const confirmed = await confirmPendingBooking(payment.bookingId, tx);
      if (confirmed) {
        await capturePayment(payment.id, event.paymentId, false, tx);
        await scheduleBookingReminders(
          {
            bookingId: payment.bookingId,
            startsAt: confirmed.startsAt,
            confirmedAt: now,
          },
          tx,
        );
        await updateWebhookEvent(
          recorded.id,
          {
            outcome: "confirmed",
            bookingId: payment.bookingId,
            processedAt: now,
          },
          tx,
        );
        options.beforeCommit?.();
        return { status: "confirmed" };
      }

      const status = await readBookingStatus(payment.bookingId, tx);
      if (status === "confirmed") {
        await updateWebhookEvent(
          recorded.id,
          {
            outcome: "ignored",
            bookingId: payment.bookingId,
            processedAt: now,
          },
          tx,
        );
        return { status: "ignored", reason: "already_confirmed" };
      }

      if (payment.status === "captured" || payment.status === "refunded") {
        await updateWebhookEvent(
          recorded.id,
          {
            outcome: "ignored",
            bookingId: payment.bookingId,
            processedAt: now,
          },
          tx,
        );
        return { status: "ignored", reason: "booking_ended" };
      }

      if (status === "expired" || status === "cancelled") {
        await capturePayment(payment.id, event.paymentId, true, tx);
        await updateWebhookEvent(
          recorded.id,
          {
            outcome: "refused",
            refusal: "booking_ended",
            bookingId: payment.bookingId,
            processedAt: now,
          },
          tx,
        );
        options.beforeCommit?.();
        return { status: "refund_required" };
      }

      await updateWebhookEvent(
        recorded.id,
        {
          outcome: "refused",
          refusal: "booking_ended",
          bookingId: payment.bookingId,
          processedAt: now,
        },
        tx,
      );
      return { status: "ignored", reason: "booking_ended" };
    });
  } catch (error) {
    if (isEventReplay(error)) return { status: "replay" };

    // An unknown provider order is acknowledged without retaining an event row or creating anything
    // else. Throwing through the transaction rolls the first insert back with no partial record.
    if (error instanceof UnknownOrder) {
      return { status: "ignored", reason: "unknown_order" };
    }

    throw error;
  }
}

export async function reconcileRefundWebhook(
  event: RefundWebhookEvent,
  options: { now?: Date; beforeCommit?: () => void } = {},
): Promise<RefundReconciliationResult> {
  const now = options.now ?? new Date();
  const db = getDb();

  try {
    return await db.transaction(async (tx) => {
      const recorded = await insertWebhookEvent(event, tx);
      if (!recorded) throw new Error("Webhook event insert returned no row");

      // Lock payments before bookings so concurrent webhook and owner actions never deadlock.
      const payment = await lockPaymentByPaymentId(
        event.provider,
        event.paymentId,
        tx,
      );
      if (!payment) throw new UnknownPayment();

      if (event.amount !== payment.amount) {
        await updateWebhookEvent(
          recorded.id,
          {
            outcome: "refused",
            refusal: "amount_mismatch",
            bookingId: payment.bookingId,
            processedAt: now,
          },
          tx,
        );
        return { status: "refused", reason: "amount_mismatch" };
      }

      if (
        normalizedCurrency(event.currency) !==
        normalizedCurrency(payment.currency)
      ) {
        await updateWebhookEvent(
          recorded.id,
          {
            outcome: "refused",
            refusal: "currency_mismatch",
            bookingId: payment.bookingId,
            processedAt: now,
          },
          tx,
        );
        return { status: "refused", reason: "currency_mismatch" };
      }

      if (event.kind === "refunded") {
        if (payment.status === "refunded") {
          if (payment.providerRefundId === event.refundId) {
            await updateWebhookEvent(
              recorded.id,
              {
                outcome: "ignored",
                bookingId: payment.bookingId,
                processedAt: now,
              },
              tx,
            );
            return { status: "ignored", reason: "already_refunded" };
          }

          await updateWebhookEvent(
            recorded.id,
            {
              outcome: "refused",
              refusal: "refund_id_mismatch",
              bookingId: payment.bookingId,
              processedAt: now,
            },
            tx,
          );
          return { status: "refused", reason: "refund_id_mismatch" };
        }

        if (payment.status !== "captured") {
          await updateWebhookEvent(
            recorded.id,
            {
              outcome: "ignored",
              bookingId: payment.bookingId,
              processedAt: now,
            },
            tx,
          );
          return { status: "ignored", reason: "stale_refund" };
        }

        if (
          payment.providerRefundId !== null &&
          payment.providerRefundId !== event.refundId
        ) {
          await updateWebhookEvent(
            recorded.id,
            {
              outcome: "refused",
              refusal: "refund_id_mismatch",
              bookingId: payment.bookingId,
              processedAt: now,
            },
            tx,
          );
          return { status: "refused", reason: "refund_id_mismatch" };
        }

        await settlePaymentFromWebhook(payment.id, event.refundId, now, tx);
        await cancelBookingIfConfirmed(payment.bookingId, now, tx);
        await deleteUnsentRemindersForBooking(payment.bookingId, tx);
        await updateWebhookEvent(
          recorded.id,
          {
            outcome: "refunded",
            bookingId: payment.bookingId,
            processedAt: now,
          },
          tx,
        );
        options.beforeCommit?.();
        return { status: "refunded" };
      }

      if (
        payment.providerRefundId !== null &&
        payment.providerRefundId !== event.refundId
      ) {
        await updateWebhookEvent(
          recorded.id,
          {
            outcome: "ignored",
            bookingId: payment.bookingId,
            processedAt: now,
          },
          tx,
        );
        return { status: "ignored", reason: "stale_refund" };
      }

      if (
        payment.status !== "refunded" &&
        !(payment.status === "captured" && payment.refundRequired)
      ) {
        await updateWebhookEvent(
          recorded.id,
          {
            outcome: "ignored",
            bookingId: payment.bookingId,
            processedAt: now,
          },
          tx,
        );
        return { status: "ignored", reason: "stale_refund" };
      }

      await rearmRefundAfterWebhookFailure(payment.id, now, tx);
      await updateWebhookEvent(
        recorded.id,
        {
          outcome: "refund_failed",
          bookingId: payment.bookingId,
          processedAt: now,
        },
        tx,
      );
      options.beforeCommit?.();
      return { status: "refund_failed" };
    });
  } catch (error) {
    if (isEventReplay(error)) return { status: "replay" };

    if (error instanceof UnknownPayment) {
      return { status: "ignored", reason: "unknown_payment" };
    }

    throw error;
  }
}
