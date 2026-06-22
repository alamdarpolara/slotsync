import * as z from "zod";

export class EnvironmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EnvironmentError";
    // Extending a built-in breaks instanceof when compiling below ES2022.
    Object.setPrototypeOf(this, EnvironmentError.prototype);
  }
}

const POSTGRES_SCHEME = /^postgres(ql)?:\/\//i;

// Never throws: Zod keeps running checks after one has already failed.
function isPostgresConnectionString(value: string): boolean {
  if (!POSTGRES_SCHEME.test(value)) {
    return false;
  }

  try {
    return new URL(value).hostname.length > 0;
  } catch {
    return false;
  }
}

const connectionUrlError =
  "Must be a PostgreSQL connection string, postgres:// or postgresql://";

// Clerk key shapes come from the dashboard: pk_ and sk_, then the instance kind.
const CLERK_PUBLISHABLE_KEY_PATTERN = /^pk_(test|live)_[A-Za-z0-9$]+$/;
const CLERK_SECRET_KEY_PATTERN = /^sk_(test|live)_[A-Za-z0-9$]+$/;

const publishableKeyError =
  "Must be a Clerk publishable key, pk_test_ or pk_live_, copied from the Clerk dashboard";
const secretKeyError =
  "Must be a Clerk secret key, sk_test_ or sk_live_, copied from the Clerk dashboard";

// The prefixes each provider's dashboard issues. They are checked here rather than at the point of
// use so a transposed pair — a Razorpay key id pasted into a Stripe variable, or a webhook secret
// pasted into a key secret — is named at resolution time instead of failing as an opaque 401 from a
// provider. The two Razorpay secrets have no published prefix, so they are only required to be
// non-empty; a shape this file cannot verify is not a shape this file invents.
const STRIPE_PUBLISHABLE_KEY_PATTERN = /^pk_(test|live)_[A-Za-z0-9]+$/;
const STRIPE_SECRET_KEY_PATTERN = /^sk_(test|live)_[A-Za-z0-9]+$/;
const STRIPE_WEBHOOK_SECRET_PATTERN = /^whsec_[A-Za-z0-9]+$/;
const RAZORPAY_KEY_ID_PATTERN = /^rzp_(test|live)_[A-Za-z0-9]+$/;

const stripePublishableKeyError =
  "Must be a Stripe publishable key, copied from the Stripe dashboard";
const stripeSecretKeyError =
  "Must be a Stripe secret key, copied from the Stripe dashboard";
const stripeWebhookSecretError =
  "Must be the signing secret of one Stripe webhook endpoint, not the secret key";
const razorpayKeyIdError =
  "Must be a Razorpay key id, copied from the Razorpay dashboard";
const razorpaySecretError =
  "Must be the secret the Razorpay dashboard showed once";
const razorpayWebhookSecretError =
  "Must be the secret of one Razorpay webhook, which is not the key secret";

// Never throws: a URL that cannot be parsed is exactly the case this is asking about.
function isAbsoluteAppUrl(value: string): boolean {
  if (value.endsWith("/")) {
    return false;
  }

  try {
    const protocol = new URL(value).protocol;

    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

const appUrlError =
  "Must be an absolute http:// or https:// URL with no trailing slash, such as https://booking.example.com";

// A value still carrying the template's own marker is a value nobody replaced. All seven are checked
// for it, including the two Razorpay secrets whose shape no document publishes: without this check a
// verbatim copy of .env.example is refused for the four prefix-shaped variables and quietly accepts
// the other two, which then fail at the provider as an opaque 401 with nothing naming the cause. It
// runs last in each chain, so a placeholder that also has the wrong prefix is reported as the wrong
// prefix — both sentences name the variable, and the shape one is the more specific of the two.
const stillPlaceholderError =
  "Is still the placeholder from .env.example; put the real value from the provider's dashboard here";

const notPlaceholder = (value: string) => !value.includes("YOUR_");
const notDatabasePlaceholder = (value: string) =>
  !value.includes("YOUR_") && !/\/\/USER:PASSWORD@HOST(?::|\/|$)/i.test(value);

// The seven variables Feature 8 reads, listed in src/config/payments.ts. Every one is optional, for
// the reason recorded there rather than repeated here. tests/payments-config.test.cjs asserts that
// these keys are exactly PROVIDER_ENVIRONMENT_VARIABLES, so the list in that module and the shape in
// this one cannot drift apart in either direction: a name added there and not here is a variable the
// application would silently never read, and a name added here and not there is one no proof covers.
