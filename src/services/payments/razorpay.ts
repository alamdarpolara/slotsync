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
