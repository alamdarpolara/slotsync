import { createHmac, timingSafeEqual } from "node:crypto";

import { env } from "@/config/env";
import {
  RAZORPAY_API_BASE_URL,
  RAZORPAY_EVENT_MAX_AGE_SECONDS,
} from "@/config/payments";
import { isKnownCurrency } from "@/lib/format";

import {
  ProviderConfigurationError,
  type OrderRedirectResult,
  type OrderRequest,
  type OrderResult,
  type PaymentProvider,
  type ProviderEvent,
  type ProviderEventKind,
  type RefundRequest,
  type RefundResult,
  type VerificationResult,
  type WebhookDelivery,
} from "./provider";
import {
  callProvider,
  jsonRequest,
  readJson,
  type Transport,
} from "./transport";

// Razorpay, reached over an injected transport.
//
// Both halves live here: the order call and the webhook verification. They share a credential set and a
// base URL, and splitting them would put a wire format in two files instead of one — which is the thing
// `provider.ts` exists to prevent.
//
// The payment signature a checkout handler receives — HMAC-SHA256 of `order_id|payment_id` keyed with
// `RAZORPAY_KEY_SECRET` — is **not implemented here and must not be**: a client callback is never
// evidence of payment, it is a browser saying it finished, and confirmation reads a signed webhook
// delivery and the stored row and nothing else. Note also the different key: that one uses the API key
// secret, this file's verification uses the webhook secret, and confusing the two is the commonest way
// an integration ends up trusting its own frontend.

// Exported because the webhook route has to read these headers, and a route that hardcoded them would be
// a second file outside this module that knows a Razorpay header. A case asserts no such file exists.
export const RAZORPAY_SIGNATURE_HEADER = "x-razorpay-signature";
export const RAZORPAY_EVENT_ID_HEADER = "x-razorpay-event-id";

const ORDERS_URL = `${RAZORPAY_API_BASE_URL}/orders`;
const refundUrl = (providerPaymentId: string): string =>
  `${RAZORPAY_API_BASE_URL}/payments/${encodeURIComponent(providerPaymentId)}/refund`;

// One entry, and not a catalogue. This application routes INR here and nothing else, the account is an
// Indian one, and a longer list written beside the provider is exactly the catalogue the routing rule
// refuses to maintain — the provider's own 400 is the final word for anything it will not charge, and
// `callProvider` maps that to a typed refusal.
const SUPPORTED_CURRENCIES = ["INR"] as const;

// The events this provider translates. Everything else answers `unrecognised`, which is acknowledged,
// recorded and acted on by nothing.
//
// `order.paid` is deliberately *not* here even though it means roughly the same thing as
// `payment.captured`: its amount lives at `payload.order.entity` rather than `payload.payment.entity`, so
// accepting it would mean a second place to read an amount from, and reading the amount from the wrong
// entity is a worse failure than recording an event and doing nothing about it. The dashboard is
// configured to send `payment.captured`, and `docs/razorpay-smoke.md` says so.
const KIND_FOR_EVENT_TYPE: Readonly<Record<string, ProviderEventKind>> = {
  "payment.captured": "captured",
  "payment.failed": "failed",
  "refund.processed": "refunded",
  "refund.failed": "refund_failed",
};

// Razorpay gives the duplicate-receipt refusal no error code of its own: its documentation answers a
// second order under one receipt with the same `BAD_REQUEST_ERROR` every other validation failure uses,
// distinguished only by the sentence "An order with the same receipt value has already been created on
// this account". So recognising it means reading a sentence, which is fragile, and the real defence is
// `payments_provider_order_unique` and `payments_booking_live_unique` in the database rather than this
// match. What the match buys is the *reason*: a retry told "duplicate" is a retry that can look up the
// order that already exists, and one told "refused" would look like a bad request to an operator.
const DUPLICATE_DESCRIPTION =
  /duplicate|already been (?:created|used|processed)|fully refunded already/i;

// Read at construction and never at import, which is what makes the module importable on a machine with
// no Razorpay account — including every machine that runs this suite.
//
// One variable is named per sentence rather than all three at once, unlike `readEnv()`. That is a
// deliberate difference: `readEnv()` runs once at startup over a schema, where an operator reads a list;
// this runs at construction, where the operator is already looking at the failure and the second missing
// variable costs one more run to discover.
function readCredentials(): {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
} {
  const keyId = env.RAZORPAY_KEY_ID;
  const keySecret = env.RAZORPAY_KEY_SECRET;
  const webhookSecret = env.RAZORPAY_WEBHOOK_SECRET;

  if (keyId === undefined || keyId.length === 0) {
    throw new ProviderConfigurationError(MISSING_KEY_ID);
  }

  if (keySecret === undefined || keySecret.length === 0) {
    throw new ProviderConfigurationError(MISSING_KEY_SECRET);
  }

  if (webhookSecret === undefined || webhookSecret.length === 0) {
    throw new ProviderConfigurationError(MISSING_WEBHOOK_SECRET);
  }

  return { keyId, keySecret, webhookSecret };
}

// Each names its variable and nothing else. A value in a message is a value in a log, an error report and
// a screenshot.
const MISSING_KEY_ID =
  "The Razorpay provider cannot be constructed because RAZORPAY_KEY_ID is not set.";
const MISSING_KEY_SECRET =
  "The Razorpay provider cannot be constructed because RAZORPAY_KEY_SECRET is not set.";
const MISSING_WEBHOOK_SECRET =
  "The Razorpay provider cannot be constructed because RAZORPAY_WEBHOOK_SECRET is not set.";

// Hex digests, compared in constant time and with a length guard first, because `timingSafeEqual` throws
// on unequal lengths and a throw here would be a fault where the interface promises an answer.
function sameHex(expected: string, actual: string): boolean {
  if (expected.length !== actual.length) {
    return false;
  }

  return timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function readInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value)
    ? value
    : undefined;
}

// `payload.payment.entity`, or undefined. Every step is a shape check rather than a cast, because these
// are somebody else's bytes and the alternative is a `TypeError` from a delivery that verified correctly.
function readPaymentEntity(
  body: Record<string, unknown>,
): Record<string, unknown> | undefined {
  const payload = body.payload;

  if (!isRecord(payload)) {
    return undefined;
  }

  const payment = payload.payment;

  if (!isRecord(payment)) {
    return undefined;
  }

  return isRecord(payment.entity) ? payment.entity : undefined;
}

function readRefundEntity(
  body: Record<string, unknown>,
): Record<string, unknown> | undefined {
  const payload = body.payload;

  if (!isRecord(payload)) {
    return undefined;
  }

  const refund = payload.refund;

  if (!isRecord(refund)) {
    return undefined;
  }

  return isRecord(refund.entity) ? refund.entity : undefined;
}

export function createRazorpayProvider(transport: Transport): PaymentProvider {
  const { keyId, keySecret, webhookSecret } = readCredentials();

  // Computed once. HTTP Basic with the key id as the username and the key secret as the password, which
  // is what `curl -u KEY_ID:KEY_SECRET` in Razorpay's own documentation sends.
  const authorization = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`;

  async function createOrder(order: OrderRequest): Promise<OrderResult> {
    const currency = order.currency.trim().toUpperCase();

    const call = await callProvider(
      transport,
      jsonRequest({
        url: ORDERS_URL,
        headers: { authorization },
        value: {
          amount: order.amount,
          currency,
          // The booking's own identifier: under Razorpay's forty-character cap at thirty-six, and unique
          // per merchant, which is what makes a retried order for one booking collide instead of
          // silently minting a second one.
          receipt: order.bookingId,
          // One key and nothing else. Notes travel to the dashboard and to every delivery about this
          // order, so they are the wrong place for a customer's name, email address or phone number.
          notes: { booking_id: order.bookingId },
          // Stated rather than left to the default, because the default changing under a deployment
          // would leave money authorised and never captured — a payment taken and a booking unconfirmed.
          payment_capture: true,
        },
      }),
      {
        // Closes over the request, so an answer that disagrees with what was asked for is refused rather
        // than recorded. A provider module is the one place an amount could quietly change, and this is
        // what stops it changing here.
        read(rawBody) {
          const fields = readJson(rawBody);

          if (fields === undefined) {
            return undefined;
          }

          const providerOrderId = readString(fields.id);

          if (providerOrderId === undefined) {
            return undefined;
          }

          // A new order is `created`. Anything else is not an order a checkout can be opened against,
          // and reading it as one would hand a customer a payment page for a charge that already
          // happened or already failed.
          if (fields.status !== "created") {
            return undefined;
          }

          const amount = readInteger(fields.amount);

          if (amount === undefined || amount !== order.amount) {
            return undefined;
          }

          const answered = readString(fields.currency);

          if (
            answered === undefined ||
            answered.trim().toUpperCase() !== currency
          ) {
            return undefined;
          }

          return { providerOrderId, amount, currency };
        },
        isDuplicate(status, rawBody) {
          if (status < 400 || status >= 500) {
            return false;
          }

          const description = readJson(rawBody)?.error;

          return (
            isRecord(description) &&
            DUPLICATE_DESCRIPTION.test(
              readString(description.description) ?? "",
            )
          );
        },
        refusalMessage(_status, rawBody) {
          const error = readJson(rawBody)?.error;

          // Razorpay's own description of what was wrong with the request, which is safe to show because
          // it describes the request — "The amount must be at least INR 1.00" — and never the customer.
          return isRecord(error) ? readString(error.description) : undefined;
        },
      },
    );

    return call.ok
      ? {
          ok: true,
          // Razorpay serves no page to redirect to: its own script opens the checkout in place over the
          // pay step, so there is nowhere to send a browser and a URL here would be a lie.
          order: { ...call.value, redirectUrl: null },
        }
      : { ok: false, failure: call.failure };
  }

  async function createRefund(refund: RefundRequest): Promise<RefundResult> {
    const paymentId = refund.providerPaymentId.trim();

    if (paymentId.length === 0) {
      return {
        ok: false,
        failure: {
          reason: "refused",
          message:
            "A provider payment reference is required to issue a refund.",
        },
      };
    }

    const currency = refund.currency.trim().toUpperCase();

    const call = await callProvider<RefundResult>(
      transport,
      jsonRequest({
        url: refundUrl(paymentId),
        headers: { authorization },
        value: {
          amount: refund.amount,
          receipt: refund.idempotencyKey,
          notes: { booking_id: refund.bookingId },
        },
      }),
      {
        read(rawBody) {
          const fields = readJson(rawBody);

          if (fields === undefined || fields.entity !== "refund") {
            return undefined;
          }

          const providerRefundId = readString(fields.id);
          const answeredPaymentId = readString(fields.payment_id);

          if (
            providerRefundId === undefined ||
            answeredPaymentId !== paymentId
          ) {
            return undefined;
          }

          const amount = readInteger(fields.amount);

          if (amount === undefined || amount !== refund.amount) {
            return undefined;
          }

          const answered = readString(fields.currency);

          if (
            answered === undefined ||
            answered.trim().toUpperCase() !== currency
          ) {
            return undefined;
          }

          if (fields.status === "failed") {
            return {
              ok: false,
              failure: {
                reason: "refused",
                message: "Razorpay reported the refund as failed.",
              },
            };
          }

          if (fields.status !== "processed" && fields.status !== "pending") {
            return undefined;
          }

          return {
            ok: true,
            refund: {
              providerRefundId,
              status: fields.status === "processed" ? "settled" : "pending",
              amount,
              currency,
            },
          };
        },
        isDuplicate(status, rawBody) {
          if (status < 400 || status >= 500) {
            return false;
          }

          const error = readJson(rawBody)?.error;

          return (
            isRecord(error) &&
            DUPLICATE_DESCRIPTION.test(readString(error.description) ?? "")
          );
        },
        refusalMessage(_status, rawBody) {
          const error = readJson(rawBody)?.error;

          return isRecord(error) ? readString(error.description) : undefined;
        },
      },
    );

    return call.ok ? call.value : { ok: false, failure: call.failure };
  }

  function verifyDelivery(delivery: WebhookDelivery): VerificationResult {
    if (delivery.signature === undefined) {
      return { ok: false, reason: "unsigned" };
    }

    // Over the raw bytes, keyed with the webhook secret, hex — and checked before anything is parsed,
    // because a body that has been parsed and re-serialised never reproduces the bytes that were signed.
    const expected = createHmac("sha256", webhookSecret)
      .update(delivery.rawBody, "utf8")
      .digest("hex");

    if (!sameHex(expected, delivery.signature)) {
      return { ok: false, reason: "signature" };
    }

    let parsed: unknown;

    try {
      parsed = JSON.parse(delivery.rawBody);
    } catch {
      return { ok: false, reason: "malformed" };
    }

    if (!isRecord(parsed)) {
      return { ok: false, reason: "malformed" };
    }

    const createdAt = readInteger(parsed.created_at);

    if (createdAt === undefined) {
      return { ok: false, reason: "malformed" };
    }

    // Razorpay's scheme signs the body alone, with no timestamp in the signature at all, so the only age
    // available is the event's own `created_at` — read from a body whose signature has just been
    // checked, which is the only reason reading it is legitimate. This is a *day*-wide window over the
    // age of the event and it is **not** the replay defence; the unique constraint on
    // (provider, provider_event_id) is. Stripe's 300 seconds is a different measurement of a different
    // thing, and the two constants are named differently on purpose.
    const ageSeconds = delivery.receivedAt.getTime() / 1000 - createdAt;

    if (
      ageSeconds > RAZORPAY_EVENT_MAX_AGE_SECONDS ||
      ageSeconds < -RAZORPAY_EVENT_MAX_AGE_SECONDS
    ) {
      return { ok: false, reason: "stale" };
    }

    // The header is the reliable source: Razorpay sends the event identifier there, and a body's own `id`
    // is the fallback for a delivery that arrived without one. Reading only the body would mean a
    // delivery with no `id` could not be deduplicated at all.
    const providerEventId = delivery.eventIdHeader ?? readString(parsed.id);

    if (providerEventId === undefined) {
      return { ok: false, reason: "malformed" };
    }

    const eventType = readString(parsed.event) ?? "";
    const kind = KIND_FOR_EVENT_TYPE[eventType] ?? "unrecognised";
    const isRefundEvent = kind === "refunded" || kind === "refund_failed";
    // Read refund facts from payload.refund.entity so partial dashboard refunds cannot match full-charge amounts.
    const entity = isRefundEvent
      ? readRefundEntity(parsed)
      : readPaymentEntity(parsed);
    const amount =
      entity === undefined ? undefined : readInteger(entity.amount);
    const currency =
      entity === undefined ? undefined : readString(entity.currency);

    const event: ProviderEvent = {
      providerEventId,
      eventType,
      kind,
      providerOrderId:
        isRefundEvent || entity === undefined
          ? undefined
          : readString(entity.order_id),
      providerPaymentId:
        entity === undefined
          ? undefined
          : readString(isRefundEvent ? entity.payment_id : entity.id),
      providerRefundId:
        !isRefundEvent || entity === undefined
          ? undefined
          : readString(entity.id),
      amount,
      // Uppercase, so a comparison with `payments.currency` is between two shapes that are both
      // uppercase — `char(3)` stores what was written and Razorpay answers uppercase already.
      currency: currency === undefined ? undefined : currency.toUpperCase(),
    };

    return { ok: true, event };
  }

  function supportsCurrency(currency: string): boolean {
    if (!isKnownCurrency(currency.trim().toUpperCase())) {
      return false;
    }

    return (SUPPORTED_CURRENCIES as readonly string[]).includes(
      currency.trim().toUpperCase(),
    );
  }

  async function retrieveOrderRedirectUrl(): Promise<OrderRedirectResult> {
    return { ok: true, redirectUrl: null };
  }

  return {
    name: "razorpay",
    verifyDelivery,
    createOrder,
    retrieveOrderRedirectUrl,
    createRefund,
    supportsCurrency,
  };
}
