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

// Rupees, and the only currency literal in this file. It is a routing key — which provider to ask — and
// not a list of what can be charged. Razorpay's own supported list is one entry long and lives in its own
// module; Stripe's is whatever Stripe's runtime says, and neither is repeated here.
const RUPEE = "INR";

export type ProviderSelection =
  | { ok: true; name: ProviderName; provider: PaymentProvider }
  | { ok: false; failure: OrderFailure };

// Trimmed and case-folded before anything is decided, because the two facts that make the raw value
// unusable are both already true in this tree: `services.currency` is `char(3)` and Postgres **pads** a
// shorter value, so a two-letter code arrives with a trailing space rather than arriving short; and the
// two providers disagree about case, Stripe wanting lowercase on the wire and Razorpay uppercase. The
// fold happens once, here, so neither provider has to defend against a padded or lowercase code and the
// ledger never sees the fold.
function fold(currency: string): string {
  return currency.trim().toUpperCase();
}

export function providerForName(
  name: ProviderName,
  transport: Transport = fetchTransport,
): ProviderSelection {
  if (name !== "razorpay" && name !== "stripe") {
    return {
      ok: false,
      failure: {
        reason: "refused",
        message: "Unknown payment provider.",
      },
    };
  }

  try {
    const provider =
      name === "razorpay"
        ? createRazorpayProvider(transport)
        : createStripeProvider(transport);

    return { ok: true, name, provider };
  } catch (error) {
    // The one throw in the provider layer, caught in the one place that constructs. A missing credential
    // is a deployment fault rather than something a customer caused, so it becomes the typed
    // `not_configured` refusal here and nothing downstream ever sees the exception — and the sentence it
    // carries names the variable and never its value.
    if (error instanceof ProviderConfigurationError) {
      return {
        ok: false,
        failure: { reason: "not_configured", message: error.message },
      };
    }

    throw error;
  }
}

// Synchronous, and deliberately so: choosing a provider and asking it whether it can charge a currency
// are both arithmetic over values already in hand, with nothing to wait for. The first network call in
// this feature is `createOrder`, which is where the `await` belongs.
//
// The transport is a parameter with a default rather than a module-level import in disguise, so a case
// can hand in one that fails the test if it is used — which is how "the refusal happens before any order
// is created" is proved rather than asserted.
export function providerForCurrency(
  currency: string,
  transport: Transport = fetchTransport,
): ProviderSelection {
  const folded = fold(currency);
  const name: ProviderName = folded === RUPEE ? "razorpay" : "stripe";
  const selection = providerForName(name, transport);

  if (!selection.ok) {
    return selection;
  }

  const { provider } = selection;

  // Asked of the provider, and asked before any order exists: a provider that cannot charge this
  // currency must not be left holding an order for a charge that could never have been made.
  if (!provider.supportsCurrency(folded)) {
    return {
      ok: false,
      failure: {
        reason: "refused",
        // Routing's own sentence, because there is no provider response to quote — nothing was sent. It
        // names the code and the provider, both of which describe the request rather than the customer,
        // so it is as safe to show as the provider's own refusals are.
        message: `${name === "razorpay" ? "Razorpay" : "Stripe"} cannot charge ${folded}.`,
      },
    };
  }

  return selection;
}
