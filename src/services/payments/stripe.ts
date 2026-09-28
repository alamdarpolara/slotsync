import { createHmac, timingSafeEqual } from "node:crypto";

import { env } from "@/config/env";
import {
  STRIPE_API_BASE_URL,
  STRIPE_API_VERSION,
  STRIPE_SESSION_EXPIRY_SECONDS,
  STRIPE_SIGNATURE_TOLERANCE_SECONDS,
} from "@/config/payments";
import { isKnownCurrency } from "@/lib/format";
import { absoluteHref, holdHref, paymentReturnHref } from "@/lib/links";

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
  formRequest,
  readJson,
  type Transport,
} from "./transport";

// Stripe Checkout Sessions, reached over an injected transport.
//
// Hosted Checkout and nothing else: no Stripe.js, no Elements, no payment-method tokens and no card
// field anywhere in this repository. The customer pays on a page Stripe serves, which is why this module
// parses a `url` out of the answer and hands it back as a redirect rather than rendering anything. A case
// asserts that `STRIPE_PUBLISHABLE_KEY` is read by nothing under `src/`, because a variable that exists
// and is unused is the one a later prompt "wires up" — and wiring it up would mean a browser-side
// integration this design does not have.
//
// Both halves live here for the same reason they live together in `razorpay.ts`: one credential set, one
// base URL, one wire format, one file.

// Exported because the webhook route has to read this header, and a route that hardcoded it would be a
// second file outside this module that knows a Stripe header.
export const STRIPE_SIGNATURE_HEADER = "stripe-signature";

const CHECKOUT_SESSIONS_URL = `${STRIPE_API_BASE_URL}/checkout/sessions`;
const REFUNDS_URL = `${STRIPE_API_BASE_URL}/refunds`;
const DUPLICATE_ERROR_CODE = /^charge_already_refunded$|idempotency/i;

// The three events this provider translates. Everything else answers `unrecognised`, which is
// acknowledged, recorded and acted on by nothing.
//
// `expired` is not a refusal and not a failure: it is Stripe saying a session lapsed, which arrives
// because `STRIPE_SESSION_EXPIRY_SECONDS` is thirty minutes and the hold is ten, so a customer who leaves
// a page open produces one by default rather than by exception.
const SESSION_KIND_FOR_EVENT_TYPE: Readonly<Record<string, ProviderEventKind>> =
  {
    "checkout.session.completed": "captured",
    "checkout.session.expired": "expired",
    "checkout.session.async_payment_failed": "failed",
  };

// Read at construction and never at import, so importing this module on a machine with no Stripe account
// costs nothing and a missing credential is loud at the moment the provider is built rather than silent
// until somebody pays.
function readCredentials(): {
  secretKey: string;
  webhookSecret: string;
  appUrl: string;
} {
  const secretKey = env.STRIPE_SECRET_KEY;
  const webhookSecret = env.STRIPE_WEBHOOK_SECRET;
  const appUrl = env.APP_URL;

  if (secretKey === undefined || secretKey.length === 0) {
    throw new ProviderConfigurationError(MISSING_SECRET_KEY);
  }

  if (webhookSecret === undefined || webhookSecret.length === 0) {
    throw new ProviderConfigurationError(MISSING_WEBHOOK_SECRET);
  }

  // Not a credential, and checked here for the same reason: a session created with no `success_url` is a
  // session Stripe refuses, and the refusal would arrive as a provider error about a request that was
  // never going to work.
  if (appUrl === undefined || appUrl.length === 0) {
    throw new ProviderConfigurationError(MISSING_APP_URL);
  }

  return { secretKey, webhookSecret, appUrl };
}

// Each names its variable and nothing else: a value in a message is a value in a log, an error report and
// a screenshot.
const MISSING_SECRET_KEY =
  "The Stripe provider cannot be constructed because STRIPE_SECRET_KEY is not set.";
const MISSING_WEBHOOK_SECRET =
  "The Stripe provider cannot be constructed because STRIPE_WEBHOOK_SECRET is not set.";
const MISSING_APP_URL =
  "The Stripe provider cannot be constructed because APP_URL is not set.";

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

// `Stripe-Signature` is `t=<unix seconds>,v1=<hex>` and can carry more than one `v1`.
//
// More than one is not a curiosity: when a webhook secret is rolled Stripe signs each delivery with both
// the old and the new secret for about twenty-four hours, so a verifier that read only the first `v1`
// would drop every delivery for a day. Any one matching is a match.
//
// `v0` is ignored on purpose. It is a scheme Stripe uses for test events and not one to accept in
// production, and treating it as a fallback would mean a signature this application cannot otherwise
// verify becomes one it does.
type SignatureHeader = { timestamp: number; signatures: string[] };

function parseSignatureHeader(header: string): SignatureHeader | undefined {
  let timestamp: number | undefined;
  const signatures: string[] = [];

  for (const part of header.split(",")) {
    // Partitioned at the first `=` rather than split on it, so a value that contains one survives.
    const separator = part.indexOf("=");

    if (separator < 0) {
      continue;
    }

    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();

    if (key === "t") {
      const seconds = Number(value);

      if (Number.isInteger(seconds)) {
        timestamp = seconds;
      }
    } else if (key === "v1" && value.length > 0) {
      signatures.push(value);
    }
  }

  // No timestamp or no `v1` is not a header this scheme can verify. Answered as a signature failure
  // rather than a malformed one, because `malformed` means the body was not what it claimed to be and
  // this is about the header.
  if (timestamp === undefined || signatures.length === 0) {
    return undefined;
  }

  return { timestamp, signatures };
}

function readDataObject(
  body: Record<string, unknown>,
): Record<string, unknown> | undefined {
  const data = body.data;

  if (!isRecord(data)) {
    return undefined;
  }

  return isRecord(data.object) ? data.object : undefined;
}

function classifyRefundEvent(
  eventType: string,
  refund: Record<string, unknown> | undefined,
): ProviderEventKind {
  if (eventType === "refund.failed") {
    return "refund_failed";
  }

  const status = refund === undefined ? undefined : readString(refund.status);

  if (status === "succeeded") {
    return "refunded";
  }

  if (
    eventType === "refund.updated" &&
    (status === "failed" || status === "canceled")
  ) {
    return "refund_failed";
  }

  return "unrecognised";
}

export type StripeProviderOptions = {
  // The clock, injectable so a case can assert that `expires_at` is exactly the floor above a known
  // instant rather than approximately it. Defaults to the real one.
  now?: () => Date;
};

export function createStripeProvider(
  transport: Transport,
  options: StripeProviderOptions = {},
): PaymentProvider {
  const { secretKey, webhookSecret, appUrl } = readCredentials();
  const now = options.now ?? ((): Date => new Date());

  // HTTP Basic with the secret key as the username and an empty password, which is what Stripe's own
  // `curl -u sk_test_...:` examples send.
  const authorization = `Basic ${Buffer.from(`${secretKey}:`).toString("base64")}`;

  async function createOrder(order: OrderRequest): Promise<OrderResult> {
    const currency = order.currency.trim().toUpperCase();
    const expiresAt =
      Math.floor(now().getTime() / 1000) + STRIPE_SESSION_EXPIRY_SECONDS;

    const call = await callProvider(
      transport,
      formRequest({
        url: CHECKOUT_SESSIONS_URL,
        headers: {
          authorization,
          // Pinned, so the rules a charge is judged by are a constant in this repository rather than a
          // dashboard setting on the account.
          "stripe-version": STRIPE_API_VERSION,
        },
        fields: {
          mode: "payment",
          // One line item, one unit, and the price built inline rather than looked up: a Price object
          // would have to exist in the Stripe account first, and a catalogue kept in two places is a
          // catalogue that drifts.
          "line_items[0][quantity]": 1,
          // Lowercase, because Stripe wants the code in lowercase while `services.currency` is `char(3)`
          // and stores it uppercase. The fold happens here and here only, so the ledger never sees it.
          "line_items[0][price_data][currency]": currency.toLowerCase(),
          "line_items[0][price_data][unit_amount]": order.amount,
          // The service's name, which is what the customer sees on Stripe's page. Not the customer's own
          // name, and not their email: Stripe's hosted page collects what it needs directly, so this
          // application sends no personal data to be stored on its behalf.
          "line_items[0][price_data][product_data][name]": order.description,
          // Absolute, because Stripe's page has to send a browser somewhere and cannot infer the origin
          // from a request that created the session. The return page carries the booking identifier in its
          // path and no session id in a query, so nothing Stripe appends can change what it says.
          success_url: absoluteHref(appUrl, paymentReturnHref(order.bookingId)),
          cancel_url: absoluteHref(appUrl, holdHref(order.bookingId)),
          // The booking id twice, in the two places Stripe keeps it: `client_reference_id` is the field
          // meant for it and appears on the session, and `metadata` is the one a webhook reader is in the
          // habit of looking in. One key in metadata and nothing else, for the same reason as Razorpay's
          // notes.
          client_reference_id: order.bookingId,
          "metadata[booking_id]": order.bookingId,
          // The thirty-minute floor, because the default is twenty-four hours and an abandoned session
          // would stay open all day.
          expires_at: expiresAt,
        },
      }),
      {
        // Closes over the request, so an answer that disagrees with what was asked for is refused rather
        // than recorded.
        read(rawBody) {
          const fields = readJson(rawBody);

          if (fields === undefined) {
            return undefined;
          }

          const providerOrderId = readString(fields.id);

          if (providerOrderId === undefined) {
            return undefined;
          }

          // A session with no URL is a session nobody can pay: Stripe omits it once a session is complete
          // or expired. Redirecting a browser to nothing would leave a customer on a page that says pay
          // with no way to.
          const redirectUrl = readString(fields.url);

          if (redirectUrl === undefined) {
            return undefined;
          }

          if (fields.status !== "open") {
            return undefined;
          }

          const amount = readInteger(fields.amount_total);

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

          return { providerOrderId, amount, currency, redirectUrl };
        },
        // Stripe does **not** refuse a second Checkout Session for one `client_reference_id` — it creates
        // both — so there is no provider-side duplicate refusal on this path and
        // `payments_booking_live_unique` is the only thing standing between a retry and two open sessions.
        // What Stripe does refuse is an `Idempotency-Key` reused with different parameters, and that is
        // the duplicate shape this maps. No key is sent today, and that is a decision rather than an
        // omission: the correct key identifies one *attempt*, which `OrderRequest` deliberately does not
        // carry, and the booking id would be wrong because a declined card has to produce a new session
        // rather than be handed the old one.
        isDuplicate(status, rawBody) {
          if (status < 400 || status >= 500) {
            return false;
          }

          const code = readJson(rawBody)?.error;

          return (
            isRecord(code) &&
            DUPLICATE_ERROR_CODE.test(readString(code.code) ?? "")
          );
        },
        refusalMessage(_status, rawBody) {
          const error = readJson(rawBody)?.error;

          // Stripe's own sentence about the request. Safe to carry because the request has no customer
          // detail in it to echo back, which is asserted rather than assumed.
          return isRecord(error) ? readString(error.message) : undefined;
        },
      },
    );

    return call.ok
      ? { ok: true, order: call.value }
      : { ok: false, failure: call.failure };
  }

  async function retrieveOrderRedirectUrl(
    providerOrderId: string,
  ): Promise<OrderRedirectResult> {
    const trimmedId = providerOrderId.trim();

    if (trimmedId.length === 0) {
      return {
        ok: false,
        failure: {
          reason: "refused",
          message: "A Stripe Checkout Session identifier is required.",
        },
      };
    }

    const call = await callProvider<
      { state: "open"; redirectUrl: string } | { state: "closed" }
    >(
      transport,
      {
        method: "GET",
        url: `${CHECKOUT_SESSIONS_URL}/${encodeURIComponent(trimmedId)}`,
        headers: {
          authorization,
          "stripe-version": STRIPE_API_VERSION,
          accept: "application/json",
        },
        body: undefined,
      },
      {
        read(rawBody) {
          const fields = readJson(rawBody);

          if (fields === undefined) {
            return undefined;
          }

          const id = readString(fields.id);
          const status = readString(fields.status);

          if (id === undefined || status === undefined) {
            return undefined;
          }

          if (status !== "open") {
            return { state: "closed" };
          }

          const redirectUrl = readString(fields.url);

          if (
            redirectUrl === undefined ||
            !redirectUrl.startsWith("https://")
          ) {
            return undefined;
          }

          return { state: "open", redirectUrl };
        },
        refusalMessage(_status, rawBody) {
          const error = readJson(rawBody)?.error;

          return isRecord(error) ? readString(error.message) : undefined;
        },
      },
    );

    if (!call.ok) {
      return { ok: false, failure: call.failure };
    }

    if (call.value.state === "closed") {
      return {
        ok: false,
        failure: {
          reason: "refused",
          message: "That Checkout Session is no longer open.",
        },
      };
    }

    return { ok: true, redirectUrl: call.value.redirectUrl };
  }

  async function createRefund(refund: RefundRequest): Promise<RefundResult> {
    const paymentIntent = refund.providerPaymentId.trim();

    if (paymentIntent.length === 0) {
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
      formRequest({
        url: REFUNDS_URL,
        headers: {
          authorization,
          "stripe-version": STRIPE_API_VERSION,
          "idempotency-key": refund.idempotencyKey,
        },
        fields: {
          payment_intent: paymentIntent,
          amount: refund.amount,
          "metadata[booking_id]": refund.bookingId,
        },
      }),
      {
        read(rawBody) {
          const fields = readJson(rawBody);

          if (fields === undefined || fields.object !== "refund") {
            return undefined;
          }

          const providerRefundId = readString(fields.id);
          const answeredPaymentIntent = readString(fields.payment_intent);

          if (
            providerRefundId === undefined ||
            answeredPaymentIntent !== paymentIntent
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

          if (fields.status === "failed" || fields.status === "canceled") {
            return {
              ok: false,
              failure: {
                reason: "refused",
                message: "Stripe reported the refund as failed.",
              },
            };
          }

          if (fields.status === "succeeded") {
            return {
              ok: true,
              refund: {
                providerRefundId,
                status: "settled",
                amount,
                currency,
              },
            };
          }

          if (
            fields.status === "pending" ||
            fields.status === "requires_action"
          ) {
            return {
              ok: true,
              refund: {
                providerRefundId,
                status: "pending",
                amount,
                currency,
              },
            };
          }

          return undefined;
        },
        isDuplicate(status, rawBody) {
          if (status < 400 || status >= 500) {
            return false;
          }

          const error = readJson(rawBody)?.error;

          return (
            isRecord(error) &&
            DUPLICATE_ERROR_CODE.test(readString(error.code) ?? "")
          );
        },
        refusalMessage(_status, rawBody) {
          const error = readJson(rawBody)?.error;

          return isRecord(error) ? readString(error.message) : undefined;
        },
      },
    );

    return call.ok ? call.value : { ok: false, failure: call.failure };
  }

  function verifyDelivery(delivery: WebhookDelivery): VerificationResult {
    if (delivery.signature === undefined) {
      return { ok: false, reason: "unsigned" };
    }

    const header = parseSignatureHeader(delivery.signature);

    if (header === undefined) {
      return { ok: false, reason: "signature" };
    }

    // The signed payload is the timestamp, a full stop and the raw body — so the timestamp is covered by
    // the signature and cannot be moved without invalidating it. Checked before anything is parsed.
    const expected = createHmac("sha256", webhookSecret)
      .update(`${header.timestamp}.${delivery.rawBody}`, "utf8")
      .digest("hex");

    if (!header.signatures.some((signature) => sameHex(expected, signature))) {
      return { ok: false, reason: "signature" };
    }

    // Stripe restamps `t` on every attempt, so this is the age of the *delivery* and not of the event: a
    // retry of something that happened yesterday arrives newly stamped and is accepted, and what this
    // window refuses is a captured payload replayed later. Three hundred seconds is Stripe's own
    // documented default tolerance and it is never zero, because one second of clock skew would refuse
    // every real delivery.
    const ageSeconds = Math.abs(
      delivery.receivedAt.getTime() / 1000 - header.timestamp,
    );

    if (ageSeconds > STRIPE_SIGNATURE_TOLERANCE_SECONDS) {
      return { ok: false, reason: "stale" };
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

    // Stripe sends no event-identifier header, so the body's own `id` is the normal source; the header
    // wins when something supplies one, which keeps this module honest to the interface rather than to
    // one provider's habit.
    const providerEventId = delivery.eventIdHeader ?? readString(parsed.id);

    if (providerEventId === undefined) {
      return { ok: false, reason: "malformed" };
    }

    const eventType = readString(parsed.type) ?? "";
    const sessionKind = SESSION_KIND_FOR_EVENT_TYPE[eventType];

    if (sessionKind !== undefined) {
      const session = readDataObject(parsed);
      const amount =
        session === undefined ? undefined : readInteger(session.amount_total);
      const currency =
        session === undefined ? undefined : readString(session.currency);

      const event: ProviderEvent = {
        providerEventId,
        eventType,
        kind: sessionKind,
        providerOrderId:
          session === undefined ? undefined : readString(session.id),
        providerPaymentId:
          session === undefined
            ? undefined
            : readString(session.payment_intent),
        amount,
        currency: currency === undefined ? undefined : currency.toUpperCase(),
      };

      return { ok: true, event };
    }

    if (
      eventType === "refund.created" ||
      eventType === "refund.updated" ||
      eventType === "refund.failed"
    ) {
      const refund = readDataObject(parsed);
      const kind = classifyRefundEvent(eventType, refund);
      const terminal = kind === "refunded" || kind === "refund_failed";
      const amount =
        !terminal || refund === undefined
          ? undefined
          : readInteger(refund.amount);
      const currency =
        !terminal || refund === undefined
          ? undefined
          : readString(refund.currency);

      const event: ProviderEvent = {
        providerEventId,
        eventType,
        kind,
        providerOrderId: undefined,
        providerPaymentId:
          !terminal || refund === undefined
            ? undefined
            : readString(refund.payment_intent),
        providerRefundId:
          !terminal || refund === undefined ? undefined : readString(refund.id),
        amount,
        currency: currency === undefined ? undefined : currency.toUpperCase(),
      };

      return { ok: true, event };
    }

    return {
      ok: true,
      event: {
        providerEventId,
        eventType,
        kind: "unrecognised",
        providerOrderId: undefined,
        providerPaymentId: undefined,
        amount: undefined,
        currency: undefined,
      },
    };
  }

  function supportsCurrency(currency: string): boolean {
    // Every code this runtime's `Intl` knows, and no list kept here. Stripe's own supported set is over a
    // hundred currencies and changes without this repository changing, so a catalogue beside the provider
    // would be a second source of truth that drifts; Stripe's own refusal is the final word and
    // `callProvider` maps it to a typed answer.
    return isKnownCurrency(currency.trim().toUpperCase());
  }

  return {
    name: "stripe",
    verifyDelivery,
    createOrder,
    retrieveOrderRedirectUrl,
    createRefund,
    supportsCurrency,
  };
}
