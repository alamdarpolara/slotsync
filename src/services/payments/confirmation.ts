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

