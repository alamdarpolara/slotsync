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

export function createWebhookHandler(
  options: {
    now?: () => Date;
    observeRejection?: (entry: WebhookRejection) => void;
    transport?: Transport;
  } = {},
) {
  const now = options.now ?? (() => new Date());
  const transport = options.transport ?? fetchTransport;
  const observeRejection =
    options.observeRejection ??
    ((entry) =>
      logger.warn("webhook.rejected", {
        provider: entry.provider,
        reasonClass: entry.reasonClass,
      }));

  return async function POST(request: Request): Promise<Response> {
    const signature =
      request.headers.get(RAZORPAY_SIGNATURE_HEADER) ?? undefined;
    const eventIdHeader =
      request.headers.get(RAZORPAY_EVENT_ID_HEADER) ?? undefined;

    if (signature === undefined || eventIdHeader === undefined) {
      observeRejection({
        provider: "razorpay",
        reasonClass: "signature_failure",
      });
      return Response.json({ error: "invalid_webhook" }, { status: 400 });
    }

    const rawBody = await request.text();
    let provider;

    try {
      provider = createRazorpayProvider(transport);
    } catch (error) {
      if (error instanceof ProviderConfigurationError) {
        return Response.json(
          { error: "provider_not_configured" },
          { status: 503 },
        );
      }
      throw error;
    }

    const receivedAt = now();
    const verified = provider.verifyDelivery({
      rawBody,
      signature,
      eventIdHeader,
      receivedAt,
    });

    if (!verified.ok) {
      observeRejection({
        provider: "razorpay",
        reasonClass:
          verified.reason === "stale" || verified.reason === "malformed"
            ? verified.reason
            : "signature_failure",
      });
      return Response.json({ error: "invalid_webhook" }, { status: 400 });
    }

    const event = verified.event;
    const base = {
      provider: "razorpay" as const,
      eventId: event.providerEventId,
      eventType: event.eventType,
    };

    if (event.kind === "captured") {
      if (
        event.providerOrderId === undefined ||
        event.providerPaymentId === undefined ||
        event.amount === undefined ||
        event.currency === undefined
      ) {
        return Response.json({ error: "invalid_webhook" }, { status: 400 });
      }

      const confirmation = await confirmPayment(
        {
          ...base,
          orderId: event.providerOrderId,
          paymentId: event.providerPaymentId,
          amount: event.amount,
          currency: event.currency,
        },
        { now: receivedAt },
      );

      if (confirmation.status === "refund_required") {
        try {
          await refundPaymentForOrder("razorpay", event.providerOrderId, {
            now: receivedAt,
            transport,
          });
        } catch (error) {
          logger.error("webhook.post_commit_refund_failed", {
            provider: "razorpay",
            error,
          });
        }
      }

      return Response.json({ received: true });
    }

    if (event.kind === "refunded" || event.kind === "refund_failed") {
      if (
        event.providerPaymentId === undefined ||
        event.providerRefundId === undefined ||
        event.amount === undefined ||
        event.currency === undefined
      ) {
        observeRejection({
          provider: "razorpay",
          reasonClass: "malformed",
        });
        return Response.json({ error: "invalid_webhook" }, { status: 400 });
      }

      await reconcileRefundWebhook(
        {
          ...base,
          kind: event.kind,
          paymentId: event.providerPaymentId,
          refundId: event.providerRefundId,
          amount: event.amount,
          currency: event.currency,
        },
        { now: receivedAt },
      );

      return Response.json({ received: true });
    }

    await recordIgnoredEvent(base, receivedAt);
    return Response.json({ received: true });
  };
}

export const POST = createWebhookHandler();
