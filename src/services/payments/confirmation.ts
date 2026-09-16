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
