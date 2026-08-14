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
