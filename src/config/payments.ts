// The payments configuration: which variables this feature reads, where the two providers live, and
// how old a signed delivery may be before it is refused.
//
// Every URL and every number a provider module needs is named here once, so no second file carries a
// second copy and the two cannot drift. `tests/payments-config.test.cjs` reads the literals back out
// of this file and compares them with the exported values, in the style `tests/hold-duration.test.cjs`
// already uses for `HOLD_MINUTES`, so a constant cannot quietly disagree with the number the file says
// it is.
//
// This module holds no key and reads nothing at import time. `src/config/env.ts` declares the seven
// variables as optional and each provider module reads its own lazily, at construction, and fails
// then with a sentence naming the variable and never its value.

// All seven are optional, and that is load-bearing rather than merely convenient: `readEnv()`
// resolves the whole schema on the first read of any listed key and throws one `EnvironmentError`
// naming every failure at once, so a single *required* provider variable would take `npm run ci` down
// on any machine that has not got one. Razorpay has no merchant account here and never will, so five
// of these seven are absent on the machine that runs the suite. Absence is therefore not an error at
// resolution time; it is an error at the moment a provider is constructed.
export const PROVIDER_ENVIRONMENT_VARIABLES = [
  // Hosted Checkout needs no Stripe.js and no Elements, so nothing on the server reads this one and
  // nothing in the browser needs it inlined. It is declared because it was supplied, and it stays
  // unread: Prompt 27 asserts that, so wiring it up later breaks a test rather than a decision.
  "STRIPE_PUBLISHABLE_KEY",
  // The only Stripe credential the server uses: HTTP Basic, with an empty password, on every request
  // to the base URL below.
  "STRIPE_SECRET_KEY",
  // Not the secret key. This is the per-endpoint signing secret from the Stripe webhook
  // configuration, and it is what `Stripe-Signature` is verified with.
  "STRIPE_WEBHOOK_SECRET",
  // Deliberately *not* `NEXT_PUBLIC_`-prefixed. Razorpay's key id is public and the browser does need
  // it, but the pay step is server-rendered, so the value reaches the page as a prop. A
  // `NEXT_PUBLIC_` variable is copied into the client build by Next whether or not anything reads it,
  // which would put a credential in a bundle for no benefit.
  "RAZORPAY_KEY_ID",
  // Half of the HTTP Basic pair for the Orders API. Never sent to the browser, and never the key used
  // to verify a webhook: that is the separate webhook secret below.
  "RAZORPAY_KEY_SECRET",
  // Chosen in the Razorpay dashboard when the webhook is created, so it shares no prefix with the key
  // secret and the two are easily confused. Test mode and Live mode have separate webhooks and
  // therefore separate secrets.
  "RAZORPAY_WEBHOOK_SECRET",
  // The absolute origin both providers redirect back to, and the base for every `success_url`,
  // `cancel_url` and webhook endpoint this feature hands to a provider. It did not exist before this
  // feature: no file under `src/`, no `.env.example` entry and no README line carried an absolute
  // URL, and the three Clerk redirect variables are paths rather than origins.
  "APP_URL",
] as const;

export type ProviderEnvironmentVariable =
  (typeof PROVIDER_ENVIRONMENT_VARIABLES)[number];

// Neither provider SDK is installed — `package.json` has no `stripe` and no `razorpay` — so both are
// reached over the wire by exactly one module each. That is what makes "nothing outside a provider
// module knows a wire format" satisfiable by construction rather than by discipline alone.
export const RAZORPAY_API_BASE_URL = "https://api.razorpay.com/v1";
export const STRIPE_API_BASE_URL = "https://api.stripe.com/v1";

// Loaded in the browser by the pay control, and the only third-party script the booking surface
// loads. Its `onerror` branch is the networkless degradation: a page that says the checkout could not
// be reached and offers a working retry, rather than a button that does nothing when pressed.
export const RAZORPAY_CHECKOUT_SCRIPT_URL =
  "https://checkout.razorpay.com/v1/checkout.js";

// The two providers sign differently, and the difference decides what "too old" can even mean, so the
// two windows have different names and not just different values.
//
// Stripe signs `t=<unix seconds>.<raw body>` and stamps a fresh `t` on every attempt, so `t` is the
// age of the *delivery*: a retry of an old event arrives newly stamped and is still accepted. 300
// seconds is Stripe's own documented default tolerance, and it is the check that makes a captured
// payload un-replayable. It is never 0 — one second of clock skew would refuse every real delivery.
export const STRIPE_SIGNATURE_TOLERANCE_SECONDS = 300;

// Razorpay signs the raw body alone, with no timestamp in the scheme at all, so the only age
// available is `created_at` inside the verified body — the age of the *event*, not of the delivery.
// Razorpay retries a failed delivery for hours, so a tight window here would refuse legitimate
// retries of a real payment. This one is therefore wide on purpose, and it is **not** the replay
// defence: `webhook_events_provider_event_unique` is, because a replayed event id collides and
// nothing else is touched. Reading this window as though it were Stripe's is the mistake the two
// distinct names exist to prevent.
export const RAZORPAY_EVENT_MAX_AGE_SECONDS = 86_400;
