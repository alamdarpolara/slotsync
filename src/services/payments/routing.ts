import { createRazorpayProvider } from "./razorpay";
import {
  ProviderConfigurationError,
  type OrderFailure,
  type PaymentProvider,
  type ProviderName,
} from "./provider";
import { createStripeProvider } from "./stripe";
import { fetchTransport, type Transport } from "./transport";

// Which provider charges which currency, and the only place in this repository that decides.
//
// The rule is one line: rupees go to Razorpay and everything else goes to Stripe. It lives here and
// nowhere else, and a case asserts that this is the only file outside the ones whose job is to declare
// the two providers that names both of them, because a rule re-derived in a second place is a rule that
// drifts — and the drift would be visible only as a charge attempted on a provider that cannot make it.
//
// Choosing a provider and asking whether it can charge are two different questions, and this file
// answers only the first. The second is asked **of the provider**: `payments.currency` has only ever had
// a shape check, so a code that looks like a currency is not one a provider will accept, and a catalogue
// of chargeable currencies kept beside the router would be a second source of truth about somebody
// else's capability.

