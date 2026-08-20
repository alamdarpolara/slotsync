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

export type FakeProvider = PaymentProvider & {
  createRefund(request: RefundRequest): Promise<RefundResult>;
  // Every order request this provider was handed, in order, including the ones it refused. The point of
  // keeping them is that a proof can assert what was asked for — one call, these four fields, and no
  // customer detail among them — rather than only what came back.
  readonly orders: readonly OrderRequest[];
  // Every refund request this provider was handed, in order, including the ones it refused.
  readonly refunds: readonly RefundRequest[];
  // Every delivery this provider verified, so a proof can assert that a refused one was refused before
  // anything was read out of it.
  readonly verified: readonly ProviderEvent[];
  // Script the next `createOrder` to fail, consumed in the order scripted.
  failWith(failure: OrderFailure): void;
  // Script the next `createRefund` to fail or to answer with a specific status (`pending` vs `settled`).
  failRefundWith(failure: RefundFailure): void;
  refundWithStatus(status: RefundStatus): void;
  // A delivery this provider's own `verifyDelivery` accepts, and the four options that make it one it
  // refuses. Without this a test cannot produce a valid signature for the scheme under test.
  deliveryFor(
    event: Partial<ProviderEvent> & { providerEventId: string },
    options?: FakeDeliveryOptions,
  ): WebhookDelivery;
  // The signature this provider expects over a body, so a test can tamper with one deliberately.
  sign(rawBody: string, secret?: string): string;
};

export type FakeProviderOptions = {
  name: ProviderName;
  // Which currencies this fake will charge. Razorpay defaults to INR alone, which is the routing rule's
  // own answer; Stripe defaults to every code Intl knows, because a fake that refused a well-formed
  // currency would be guessing at a catalogue nobody maintains.
  currencies?: readonly string[];
  webhookSecret?: string;
  maxAgeSeconds?: number;
};

// Hex, over the raw body, keyed with the webhook secret — the shape Razorpay's scheme has. Length
// guard first, because timingSafeEqual throws on unequal lengths and a thrown error here would be a
// fault where the interface promises an answer.
function hmacHex(secret: string, body: string): string {
  return createHmac("sha256", secret).update(body, "utf8").digest("hex");
}

function sameSignature(expected: string, actual: string): boolean {
  if (expected.length !== actual.length) {
    return false;
  }

  return timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

// Undefined rather than zero for an event that carries no amount: a missing amount and an amount of
// nothing are different facts, and only one of them can be compared with a stored row.
function readAmount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value)
    ? value
    : undefined;
}

export function createFakeProvider(options: FakeProviderOptions): FakeProvider {
  const { name } = options;
  const secret = options.webhookSecret ?? FAKE_WEBHOOK_SECRET;
  const maxAgeSeconds = options.maxAgeSeconds ?? DEFAULT_MAX_AGE_SECONDS;
  const currencies =
    options.currencies ?? (name === "razorpay" ? ["INR"] : undefined);

  const orders: OrderRequest[] = [];
  const refunds: RefundRequest[] = [];
  const verified: ProviderEvent[] = [];
  const scripted: OrderFailure[] = [];
  const scriptedRefundFailures: RefundFailure[] = [];
  const scriptedRefundStatuses: RefundStatus[] = [];
  let sequence = 0;
  let refundSequence = 0;

  function supportsCurrency(currency: string): boolean {
    if (currencies !== undefined) {
      return currencies.includes(currency.trim().toUpperCase());
    }

    return isKnownCurrency(currency.trim().toUpperCase());
  }

  function sign(rawBody: string, withSecret = secret): string {
    return hmacHex(withSecret, rawBody);
  }

  function deliveryFor(
    event: Partial<ProviderEvent> & { providerEventId: string },
    delivery: FakeDeliveryOptions = {},
  ): WebhookDelivery {
    const createdAt = delivery.createdAt ?? new Date();
    const body: FakeBody = {
      id: event.providerEventId,
      event_type: event.eventType ?? FAKE_EVENT_TYPES.captured,
      created_at: Math.floor(createdAt.getTime() / 1000),
    };

    if (event.providerOrderId !== undefined) {
      body.order_id = event.providerOrderId;
    }

    if (event.providerPaymentId !== undefined) {
      body.payment_id = event.providerPaymentId;
    }

    if (event.providerRefundId !== undefined) {
      body.refund_id = event.providerRefundId;
    }

    if (event.amount !== undefined) {
      body.amount = event.amount;
    }

    if (event.currency !== undefined) {
      body.currency = event.currency;
    }

    const signedBody = JSON.stringify(body);

    // The signature is computed over the body that was SENT, and then the body that ARRIVES is changed.
    // The other order round is not a tampered delivery at all — it is a correctly signed one — and a
    // fixture that built it that way would make the case that matters pass for the wrong reason. The
    // JSON is left well-formed on purpose, because a tampered body and a malformed one are different
    // refusals and only this one proves the signature is checked against the bytes rather than against
    // whatever a parse happened to make of them. It is also what a proxy that re-serialises JSON does by
    // accident, which is why both real providers are told to hash the body exactly as it arrived.
    const rawBody =
      delivery.tamper === true
        ? JSON.stringify({ ...body, created_at: body.created_at + 1 })
        : signedBody;

    const signed = sign(signedBody, delivery.secret);

    return {
      rawBody,
      signature: delivery.omitSignature === true ? undefined : signed,
      // The identifier goes in a header as well as in the body, because one real provider puts it only
      // in a header and a consumer that read only the body would never deduplicate its deliveries.
      eventIdHeader:
        delivery.omitEventIdHeader === true ? undefined : event.providerEventId,
      receivedAt: delivery.receivedAt ?? new Date(createdAt.getTime() + 1000),
    };
  }

  function verifyDelivery(delivery: WebhookDelivery): VerificationResult {
    if (delivery.signature === undefined) {
      return { ok: false, reason: "unsigned" };
    }

    if (!sameSignature(sign(delivery.rawBody), delivery.signature)) {
      return { ok: false, reason: "signature" };
    }

    // Parsed only after the signature is checked, so a body that is not JSON costs nothing and an
    // unsigned one is never parsed at all.
    let parsed: unknown;

    try {
      parsed = JSON.parse(delivery.rawBody);
    } catch {
      return { ok: false, reason: "malformed" };
    }

    if (!isRecord(parsed)) {
      return { ok: false, reason: "malformed" };
    }

    const createdAtSeconds = parsed.created_at;

    if (typeof createdAtSeconds !== "number") {
      return { ok: false, reason: "malformed" };
    }

    // The scheme signs no timestamp, so the only age available is the event's own, inside a body whose
    // signature has just been checked. Legitimate only for that reason: reading a timestamp out of an
    // unverified body would be trusting the thing being verified.
    const ageSeconds = delivery.receivedAt.getTime() / 1000 - createdAtSeconds;

    if (ageSeconds > maxAgeSeconds || ageSeconds < -maxAgeSeconds) {
      return { ok: false, reason: "stale" };
    }

    // The header wins when there is one, and the body's own identifier is the fallback. Both are
    // exercised, because the two real providers differ about which one exists.
    const providerEventId = delivery.eventIdHeader ?? readString(parsed.id);

    if (providerEventId === undefined) {
      return { ok: false, reason: "malformed" };
    }

    const eventType = readString(parsed.event_type) ?? "";
    const currency = readString(parsed.currency);
    const providerRefundId = readString(parsed.refund_id);
    const event: ProviderEvent = {
      providerEventId,
      eventType,
      kind: KIND_FOR_FAKE_EVENT_TYPE[eventType] ?? "unrecognised",
      providerOrderId: readString(parsed.order_id),
      providerPaymentId: readString(parsed.payment_id),
      ...(providerRefundId === undefined ? {} : { providerRefundId }),
      amount: readAmount(parsed.amount),
      // Folded to the stored case, so a comparison with payments.currency is between two shapes that
      // are both uppercase.
      currency: currency === undefined ? undefined : currency.toUpperCase(),
    };

    verified.push(event);

    return { ok: true, event };
  }

  async function createOrder(request: OrderRequest): Promise<OrderResult> {
    // Recorded whether or not it succeeded, because the call was made either way and a proof about how
    // many times a provider was asked is a proof about the requests, not the answers.
    orders.push(request);

    const failure = scripted.shift();

    if (failure !== undefined) {
      return { ok: false, failure };
    }

    if (!Number.isInteger(request.amount) || request.amount <= 0) {
      return {
        ok: false,
        failure: {
          reason: "refused",
          message: "The amount must be a positive integer count of minor units",
        },
      };
    }

    if (!supportsCurrency(request.currency)) {
      return {
        ok: false,
        failure: {
          reason: "refused",
          message: "This provider cannot charge that currency",
        },
      };
    }

    sequence += 1;

    // Deterministic rather than random, so a failure names the order it was about instead of a uuid
    // nobody can reproduce. The two prefixes are the two shapes the real providers use, and the shape
    // is the only thing borrowed: nothing parses it.
    const providerOrderId =
      name === "stripe" ? `cs_test_fake_${sequence}` : `order_fake_${sequence}`;

    return {
      ok: true,
      order: {
        providerOrderId,
        amount: request.amount,
        currency: request.currency.trim().toUpperCase(),
        // Stripe serves the page and returns its address; Razorpay's own script opens the checkout in
        // place, so there is nothing to redirect to. A fake that answered the same for both would let a
        // consumer believe the field is always there.
        redirectUrl:
          name === "stripe"
            ? `https://checkout.fake.stripe.example/pay/${providerOrderId}`
            : null,
      },
    };
  }

  async function retrieveOrderRedirectUrl(
    providerOrderId: string,
  ): Promise<OrderRedirectResult> {
    const failure = scripted.shift();

    if (failure !== undefined) {
      return { ok: false, failure };
    }

    if (providerOrderId.trim().length === 0) {
      return {
        ok: false,
        failure: {
          reason: "refused",
          message: "An order identifier is required to look up a session",
        },
      };
    }

    return {
      ok: true,
      redirectUrl:
        name === "stripe"
          ? `https://checkout.fake.stripe.example/pay/${providerOrderId}`
          : null,
    };
  }

  async function createRefund(request: RefundRequest): Promise<RefundResult> {
    refunds.push(request);

    const failure = scriptedRefundFailures.shift();

    if (failure !== undefined) {
      return { ok: false, failure };
    }

    if (
      request.providerPaymentId.trim().length === 0 ||
      request.idempotencyKey.trim().length === 0
    ) {
      return {
        ok: false,
        failure: {
          reason: "refused",
          message:
            "A refund requires a non-empty payment reference and idempotency key",
        },
      };
    }

    if (!Number.isInteger(request.amount) || request.amount <= 0) {
      return {
        ok: false,
        failure: {
          reason: "refused",
          message: "The amount must be a positive integer count of minor units",
        },
      };
    }

    if (!supportsCurrency(request.currency)) {
      return {
        ok: false,
        failure: {
          reason: "refused",
          message: "This provider cannot refund that currency",
        },
      };
    }

    refundSequence += 1;

    const providerRefundId =
      name === "stripe"
        ? `re_fake_${refundSequence}`
        : `rfnd_fake_${refundSequence}`;
    const status = scriptedRefundStatuses.shift() ?? "settled";

    return {
      ok: true,
      refund: {
        providerRefundId,
        status,
        amount: request.amount,
        currency: request.currency.trim().toUpperCase(),
      },
    };
  }

  return {
    name,
    orders,
    refunds,
    verified,
    verifyDelivery,
    createOrder,
    retrieveOrderRedirectUrl,
    createRefund,
    supportsCurrency,
    sign,
    deliveryFor,
    failWith(failure: OrderFailure) {
      scripted.push(failure);
    },
    failRefundWith(failure: RefundFailure) {
      scriptedRefundFailures.push(failure);
    },
    refundWithStatus(status: RefundStatus) {
      scriptedRefundStatuses.push(status);
    },
  };
}
