import { logger } from "@/lib/logger";
import {
  RAZORPAY_EVENT_ID_HEADER,
  RAZORPAY_SIGNATURE_HEADER,
  createRazorpayProvider,
} from "@/services/payments/razorpay";
import { ProviderConfigurationError } from "@/services/payments/provider";
import { fetchTransport, type Transport } from "@/services/payments/transport";
import {
  confirmPayment,
  reconcileRefundWebhook,
  recordIgnoredEvent,
} from "@/services/payments/confirmation";
import { refundPaymentForOrder } from "@/services/payments/refunds";

// Razorpay signs HMAC-SHA256 of the exact raw request body, using the dashboard webhook secret, and
// sends the hex digest in the provider's named signature header. Its scheme has no signed timestamp; the provider
// verifies `created_at` in the signed body against the event-age window. Do not parse before verifying.
export type WebhookRejection = {
  provider: "razorpay";
  reasonClass: "signature_failure" | "stale" | "malformed";
};
