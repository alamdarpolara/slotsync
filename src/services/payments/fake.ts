import { createHmac, timingSafeEqual } from "node:crypto";

import { isKnownCurrency } from "@/lib/format";

import type {
  OrderFailure,
  OrderRedirectResult,
  OrderRequest,
  OrderResult,
  PaymentProvider,
  ProviderEvent,
  ProviderEventKind,
  ProviderName,
  RefundFailure,
  RefundRequest,
  RefundResult,
  RefundStatus,
  VerificationResult,
  WebhookDelivery,
} from "./provider";

// The provider the default suite runs against.
//
// It is a fake in the sense that no network is involved and no credential is read. It is not a fake in
// the sense that matters: it signs a delivery with a real HMAC-SHA256 over the raw bytes, compares the
// result in constant time, refuses a body that has been changed under its signature, and answers with
// typed results rather than throwing — so the code written against it in Prompts 29, 34 and 35 is
// exercised on the same shapes the two real providers produce, and swapping the implementation is the
// only change those prompts' proofs need.
//
// Two things it deliberately does not do. It is not constructed as a third provider: `payment_provider`
// is a two-member enum and a `fake` value would have to be filtered out of every report and every
// owner-facing query, so a fake is constructed AS `razorpay` or AS `stripe` and the suite can exercise
// both routing branches without a schema change. And its event vocabulary is its own —
// `fake.payment.captured`, not `checkout.session.completed` — because a fake that knew either
// provider's event names would be a second place a consumer could learn a wire format from, which is
// the one thing `provider.ts` exists to prevent.

// A fake secret, in source, on purpose: it protects nothing and a test has to be able to reproduce a
// signature without reading an environment. No real secret is ever a default anywhere in this feature.
export const FAKE_WEBHOOK_SECRET = "fake_webhook_secret_not_a_credential";

// The fake's own event names, and the neutral meaning each one carries. Anything not in this table is
// `unrecognised`, which is how an event this application has no rule for is acknowledged and acted on
// by nothing.
export const FAKE_EVENT_TYPES = {
  captured: "fake.payment.captured",
  expired: "fake.session.expired",
  failed: "fake.payment.failed",
  refunded: "fake.refund.settled",
  refundFailed: "fake.refund.failed",
  unrelated: "fake.something.else",
} as const;

const KIND_FOR_FAKE_EVENT_TYPE: Readonly<Record<string, ProviderEventKind>> = {
  [FAKE_EVENT_TYPES.captured]: "captured",
  [FAKE_EVENT_TYPES.expired]: "expired",
  [FAKE_EVENT_TYPES.failed]: "failed",
  [FAKE_EVENT_TYPES.refunded]: "refunded",
  [FAKE_EVENT_TYPES.refundFailed]: "refund_failed",
};

// Wide enough that a test can produce a delivery and verify it in the same instant, and narrow enough
// that a stale one is a case rather than a wait. The real providers carry their own two windows in
// `src/config/payments.ts`, with two different names because they measure two different things.
const DEFAULT_MAX_AGE_SECONDS = 300;

// The shape a fake signs and reads back. Flat, and not a copy of either provider's nesting, for the
// same reason the event names are its own: a consumer that learned to reach into `payload.payment.entity`
// here would break against the real thing.
type FakeBody = {
  id: string;
  event_type: string;
  order_id?: string;
  payment_id?: string;
  refund_id?: string;
  amount?: number;
  currency?: string;
  created_at: number;
};

export type FakeDeliveryOptions = {
  // Sign with a different secret, which is what a rotated or transposed secret looks like.
  secret?: string;
  // Change one byte of the body after signing it.
  tamper?: boolean;
  // Send no signature header at all.
  omitSignature?: boolean;
  // Send no event-id header, so the body's own identifier has to be the one used.
  omitEventIdHeader?: boolean;
  // The event's own timestamp, for a staleness case.
  createdAt?: Date;
  // When the delivery arrived. Defaults to a second after the event, which is inside the window.
  receivedAt?: Date;
};

