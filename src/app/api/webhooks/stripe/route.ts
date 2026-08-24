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
    const signature = request.headers.get(STRIPE_SIGNATURE_HEADER) ?? undefined;

    if (signature === undefined) {
      observeRejection({
        provider: "stripe",
        reasonClass: "signature_failure",
      });
      return Response.json({ error: "invalid_webhook" }, { status: 400 });
    }

    const rawBody = await request.text();
    let provider;

    try {
      provider = createStripeProvider(transport, { now });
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
      eventIdHeader: undefined,
      receivedAt,
    });

    if (!verified.ok) {
      observeRejection({
        provider: "stripe",
        reasonClass:
          verified.reason === "stale" || verified.reason === "malformed"
            ? verified.reason
            : "signature_failure",
      });
      return Response.json({ error: "invalid_webhook" }, { status: 400 });
    }

    const event = verified.event;
    const base = {
      provider: "stripe" as const,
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
          await refundPaymentForOrder("stripe", event.providerOrderId, {
            now: receivedAt,
            transport,
          });
        } catch (error) {
          logger.error("webhook.post_commit_refund_failed", {
            provider: "stripe",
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
          provider: "stripe",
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
