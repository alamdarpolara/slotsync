// What the rest of the application may ask of a payment provider, and nothing more.
//
// This file is the whole of the architecture claim. Order creation, confirmation, the two webhook
// routes and the pay step all import it, and none of them imports a provider module: there is one
// interface, three implementations behind it, and no second place where a wire format is known. A
// provider SDK is not installed either — `package.json` has no `stripe` and no `razorpay` — so
// "nothing outside a provider module knows a wire format" holds by construction and not by discipline
// alone.
//
// Every answer is a typed result. Nothing here throws for an expected condition, because every way a
// provider can say no is something a customer has to be able to recover from, and a throw would turn
// a declined card into a 500.

// The two members of the `payment_provider` enum, which migration 0006 created and which this feature
// does not change. There is deliberately no third member for a test double: `FakeProvider` is
// constructed AS one of these two, so the default suite exercises both routing branches without a
// schema change, and without a value that every report and every owner-facing query would then have
// to filter out.
export type ProviderName = "razorpay" | "stripe";

// What an order is created from. Four fields, and the shape is the reason no customer detail reaches
// a provider: there is nowhere to put one. The amount and the currency come from the service row a
// booking points at, never from a form and never from a provider's echo, so a caller cannot supply an
// amount that differs from the one the booking is for.
export type OrderRequest = {
  // The booking's own identifier, carried to the provider as its reference and echoed back by every
  // delivery about it. Also the `receipt` Razorpay requires to be unique and under forty characters,
  // and the `client_reference_id` Stripe allows up to two hundred of: a uuid is thirty-six.
  bookingId: string;
  // Integer minor units. Never a float, and never divided or multiplied on the way through.
  amount: number;
  // Uppercase ISO 4217, as `services.currency` and `payments.currency` store it. A provider that wants
  // it in another case folds it on the way out and folds it back on the way in, and the difference
  // never reaches the ledger.
  currency: string;
  // The service's name, which is what a customer sees on the provider's own page. Not the customer's
  // name, and not the business's: neither is the provider's to store on our behalf.
  description: string;
};

// What an order came back as.
export type ProviderOrder = {
  providerOrderId: string;
  // Echoed from the request. A provider module that answered with anything else would be the one
  // place an amount could be quietly changed, which is why the contract checks it rather than
  // trusting it.
  amount: number;
  currency: string;
  // Where the customer goes to pay, or null when the provider's own script opens the checkout in
  // place over the pay step. Stripe serves a page and returns its address; Razorpay does not, and a
  // page that redirected to a stored Stripe URL would also be a page that broke the moment an email
  // prefetcher consumed the session — so a URL here is used once, in the response that created it,
  // and never persisted.
  redirectUrl: string | null;
};

// The ways a provider can fail to make an order. Five of them are the five shapes an HTTP call can
// answer with, mapped in `transport.ts` and never thrown; the sixth is the one that happens before any
// call is made.
export type OrderFailureReason =
  // The call did not complete inside the time allowed.
  | "timeout"
  // A 4xx: the request was wrong, or the credential was, or the amount or currency is not accepted.
  // `message` is the provider's own sentence, which is safe to show because it describes the request
  // and never the customer.
  | "refused"
  // A 5xx: the provider is broken right now. The hold stays alive and a retry is one click away.
  | "unavailable"
  // The body was not the JSON or the form it claimed to be.
  | "malformed"
  // The provider refused a reference it has already seen, which is a duplicate rather than a failure.
  | "duplicate"
  // A credential this provider needs is not in the environment. Reached at construction, not at call
  // time, and the sentence names the variable and never its value.
  | "not_configured";

export type OrderFailure = {
  reason: OrderFailureReason;
  message?: string;
};

export type OrderResult =
  { ok: true; order: ProviderOrder } | { ok: false; failure: OrderFailure };

export type OrderRedirectResult =
  | { ok: true; redirectUrl: string | null }
  | { ok: false; failure: OrderFailure };

// What a refund is created from. Five fields and no customer detail: the booking identifier for the
// provider's metadata/notes, the captured payment reference (`pay_…` on Razorpay, `pi_…` on Stripe),
// the stored integer amount and currency to verify against the provider's answer, and the attempt-scoped
// idempotency key (`${payment.id}:${refundAttempt}`, 38–39 chars, inside Razorpay's 40-char `receipt`
// cap and Stripe's `Idempotency-Key` header cap).
export type RefundRequest = {
  bookingId: string;
  providerPaymentId: string;
  amount: number;
  currency: string;
  idempotencyKey: string;
};

// `settled` means the provider reports the refund as complete (`processed` on Razorpay, `succeeded` on
// Stripe). `pending` means the provider accepted the refund and will settle or fail it later over a
// webhook (`pending` on Razorpay, `pending` or `requires_action` on Stripe). A provider answer whose
// status is `failed` or `canceled` is mapped to `{ ok: false, failure: { reason: "refused", ... } }`
// rather than carried here as a success.
export type RefundStatus = "settled" | "pending";

export type ProviderRefund = {
  providerRefundId: string;
  status: RefundStatus;
  amount: number;
  currency: string;
};

export type RefundFailureReason = OrderFailureReason;

export type RefundFailure = {
  reason: RefundFailureReason;
  message?: string;
};

export type RefundResult =
  { ok: true; refund: ProviderRefund } | { ok: false; failure: RefundFailure };

// What a webhook route hands to a provider: the bytes exactly as they arrived, and the two headers the
// schemes differ about. Nothing here is parsed first, because both providers sign the RAW body and a
// body that has been parsed and re-serialised never reproduces the bytes that were signed.
export type WebhookDelivery = {
  rawBody: string;
  // The signature header, or undefined when the delivery arrived without one.
  signature: string | undefined;
  // Razorpay puts the event identifier in a header and not in the body, so the body alone cannot
  // deduplicate a delivery. Stripe puts it in the body and sends no such header. One field, read from
  // a header by one provider and ignored by the other, is cheaper than two shapes.
  eventIdHeader: string | undefined;
  // When this delivery arrived. Stripe signs its own timestamp, so its staleness check is against the
  // signed `t`; Razorpay signs no timestamp at all, so the only age available is the event's own
  // `created_at` inside the verified body, measured against this.
  receivedAt: Date;
};

// Why a delivery was not verified. All four are answered rather than thrown, and all four are a 4xx
// with nothing written: an unverified delivery is not evidence of anything.
export type VerificationFailure =
  // No signature header at all.
  | "unsigned"
  // A signature that does not match the bytes, the secret, or the scheme.
  | "signature"
  // Older than the window this provider's scheme allows.
  | "stale"
  // Verified, and then not the shape it claimed to be.
  | "malformed";

export type VerificationResult =
  | { ok: true; event: ProviderEvent }
  | { ok: false; reason: VerificationFailure };

// What a delivery means, in the four facts confirmation needs and one neutral word for the rest.
export type ProviderEvent = {
  // The provider's own event identifier, which is the idempotency key `webhook_events` is unique on.
  providerEventId: string;
  // The provider's own event name — `payment.captured`, `checkout.session.completed` — recorded in
  // `webhook_events.event_type` because that column exists and because a name nobody translates is
  // still the name worth keeping.
  eventType: string;
  // What the event means, so that confirmation never has to know a provider's vocabulary. This is the
  // half of the translation that keeps "nothing outside a provider module knows a wire format" true on
  // the webhook side as well as the order side.
  kind: ProviderEventKind;
  // The provider's payment reference when the event represents a captured payment or a refund against
  // one. Razorpay puts it in `payload.payment.entity.id` (or `payload.refund.entity.payment_id`);
  // Stripe puts it in the Checkout Session's `payment_intent` (or the Refund's `payment_intent`).
  providerPaymentId: string | undefined;
  // The provider's refund reference (`rfnd_…` on Razorpay, `re_…` on Stripe) when the event is about a
  // refund (`refunded` or `refund_failed`); undefined on non-refund events.
  providerRefundId?: string | undefined;
  // The order this event is about, or undefined when it is about an order this application never made
  // — which is acknowledged and dropped, and writes no row in any table but the one that records the
  // delivery.
  providerOrderId: string | undefined;
  // Integer minor units, and undefined rather than zero for an event that carries no amount.
  amount: number | undefined;
  // Uppercase, folded back from whatever case the provider used, so a comparison against
  // `payments.currency` is a comparison between two stored shapes.
  currency: string | undefined;
};

// Captured is the only one that confirms a booking. Expired is how Stripe says a Checkout session
// lapsed, which is a sweep rather than a refusal; failed is a declined payment, which leaves the hold
// alone; refunded settles a pending or dashboard-initiated full refund; refund_failed reconciles an
// asynchronous refund bounce back to `refund_required = true`; and unrecognised is an event this
// application has no rule for, which is acknowledged and recorded and acted on by nothing.
export type ProviderEventKind =
  | "captured"
  | "expired"
  | "failed"
  | "refunded"
  | "refund_failed"
  | "unrecognised";

// Thrown by a provider's constructor, and only there, when a credential it needs is absent.
//
// Construction throwing looks like a contradiction of "nothing here throws", and it is not: a missing
// credential is a deployment fault rather than a condition a customer caused, so it is loud at the
// moment the provider is built rather than silent until somebody pays. It is also the only way the
// laziness rule can be enforced — importing a provider module reads nothing, so there is no earlier
// moment to fail at. `routing.ts` is the one place that constructs, and it catches this and answers it
// as the typed `not_configured` refusal, so nothing downstream ever sees it and no customer does either.
// The sentence names the variable and never its value.
export class ProviderConfigurationError extends Error {
  override readonly name = "ProviderConfigurationError";
}

// The one interface. Four questions: can you charge this, make me an order, refund this captured
// payment, and is this delivery real.
export type PaymentProvider = {
  readonly name: ProviderName;
  // Synchronous, because verifying a signature is arithmetic over bytes already in hand and has
  // nothing to wait for.
  verifyDelivery(delivery: WebhookDelivery): VerificationResult;
  createOrder(request: OrderRequest): Promise<OrderResult>;
  retrieveOrderRedirectUrl?(
    providerOrderId: string,
  ): Promise<OrderRedirectResult>;
  createRefund(request: RefundRequest): Promise<RefundResult>;
  // Asked of the provider rather than answered from a catalogue kept beside it, because
  // `payments.currency` has only ever had a shape check and the provider's word is the final one. A
  // provider that refuses a currency at order time is mapped to the same typed refusal.
  supportsCurrency(currency: string): boolean;
};
