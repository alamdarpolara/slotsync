import { logger } from "@/lib/logger";
import {
  createStripeProvider,
  STRIPE_SIGNATURE_HEADER,
} from "@/services/payments/stripe";
import { ProviderConfigurationError } from "@/services/payments/provider";
import { fetchTransport, type Transport } from "@/services/payments/transport";
import {
  confirmPayment,
  reconcileRefundWebhook,
  recordIgnoredEvent,
} from "@/services/payments/confirmation";
import { refundPaymentForOrder } from "@/services/payments/refunds";

// Stripe signs `<t>.<raw body>` with HMAC-SHA256 and sends one or more v1 hex signatures in
// Stripe-Signature. The signed timestamp is checked against Stripe's 300-second tolerance before the
// provider parses the JSON. The raw bytes are passed through unchanged as UTF-8 text.
export type WebhookRejection = {
  provider: "stripe";
  reasonClass: "signature_failure" | "stale" | "malformed";
};
