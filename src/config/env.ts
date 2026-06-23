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
const providerEnvShape = {
  STRIPE_PUBLISHABLE_KEY: z
    .string({ error: stripePublishableKeyError })
    .regex(STRIPE_PUBLISHABLE_KEY_PATTERN, stripePublishableKeyError)
    .refine(notPlaceholder, { error: stillPlaceholderError })
    .optional(),
  STRIPE_SECRET_KEY: z
    .string({ error: stripeSecretKeyError })
    .regex(STRIPE_SECRET_KEY_PATTERN, stripeSecretKeyError)
    .refine(notPlaceholder, { error: stillPlaceholderError })
    .optional(),
  STRIPE_WEBHOOK_SECRET: z
    .string({ error: stripeWebhookSecretError })
    .regex(STRIPE_WEBHOOK_SECRET_PATTERN, stripeWebhookSecretError)
    .refine(notPlaceholder, { error: stillPlaceholderError })
    .optional(),
  RAZORPAY_KEY_ID: z
    .string({ error: razorpayKeyIdError })
    .regex(RAZORPAY_KEY_ID_PATTERN, razorpayKeyIdError)
    .refine(notPlaceholder, { error: stillPlaceholderError })
    .optional(),
  RAZORPAY_KEY_SECRET: z
    .string({ error: razorpaySecretError })
    .min(1, razorpaySecretError)
    .refine(notPlaceholder, { error: stillPlaceholderError })
    .optional(),
  RAZORPAY_WEBHOOK_SECRET: z
    .string({ error: razorpayWebhookSecretError })
    .min(1, razorpayWebhookSecretError)
    .refine(notPlaceholder, { error: stillPlaceholderError })
    .optional(),
  APP_URL: z
    .string({ error: appUrlError })
    .refine(isAbsoluteAppUrl, { error: appUrlError })
    .refine(notPlaceholder, { error: stillPlaceholderError })
    .optional(),
};

// Exported for the drift check above and for nothing else: the values are read through `env`, which
// resolves them on first use exactly as it resolves every other variable.
export const PROVIDER_ENV_KEYS = Object.keys(providerEnvShape);

const RESEND_API_KEY_PATTERN = /^re_[A-Za-z0-9_]+$/;
const BARE_EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const DISPLAY_EMAIL_PATTERN =
  /^[^<>]{1,120}\s<[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>$/;

function isSenderAddress(value: string): boolean {
  const trimmed = value.trim();

  return (
    BARE_EMAIL_PATTERN.test(trimmed) || DISPLAY_EMAIL_PATTERN.test(trimmed)
  );
}

const resendApiKeyError =
  "Must be a Resend API key starting with re_, copied from the Resend dashboard";
const reminderFromEmailError =
  "Must be a verified sender email address, such as bookings@yourdomain.com or Business Name <bookings@yourdomain.com>";
const whatsappAccessTokenError =
  "Must be a Meta System User permanent access token with no whitespace";
const whatsappPhoneNumberIdError =
  "Must be the numeric WhatsApp Business Phone Number ID from Meta App Dashboard";
const whatsappTemplateNameError =
  "Must be an approved WhatsApp template name using lowercase letters, digits, and underscores";
const whatsappTemplateLanguageError =
  "Must be a WhatsApp template language code such as en or en_US";

const WHATSAPP_ACCESS_TOKEN_PATTERN = /^\S{16,}$/;
const WHATSAPP_PHONE_NUMBER_ID_PATTERN = /^[1-9]\d{4,24}$/;
const WHATSAPP_TEMPLATE_NAME_PATTERN = /^[a-z0-9_]{1,512}$/;
const WHATSAPP_TEMPLATE_LANGUAGE_PATTERN = /^[a-z]{2}(?:_[A-Z]{2})?$/;

const reminderEnvShape = {
  RESEND_API_KEY: z
    .string({ error: resendApiKeyError })
    .regex(RESEND_API_KEY_PATTERN, resendApiKeyError)
    .refine(notPlaceholder, { error: stillPlaceholderError })
    .optional(),
  REMINDER_FROM_EMAIL: z
    .string({ error: reminderFromEmailError })
    .refine(isSenderAddress, { error: reminderFromEmailError })
    .refine(notPlaceholder, { error: stillPlaceholderError })
    .optional(),
  WHATSAPP_ACCESS_TOKEN: z
    .string({ error: whatsappAccessTokenError })
    .regex(WHATSAPP_ACCESS_TOKEN_PATTERN, whatsappAccessTokenError)
    .refine(notPlaceholder, { error: stillPlaceholderError })
    .optional(),
  WHATSAPP_PHONE_NUMBER_ID: z
    .string({ error: whatsappPhoneNumberIdError })
    .regex(WHATSAPP_PHONE_NUMBER_ID_PATTERN, whatsappPhoneNumberIdError)
    .refine(notPlaceholder, { error: stillPlaceholderError })
    .optional(),
  WHATSAPP_TEMPLATE_NAME: z
    .string({ error: whatsappTemplateNameError })
    .regex(WHATSAPP_TEMPLATE_NAME_PATTERN, whatsappTemplateNameError)
    .refine(notPlaceholder, { error: stillPlaceholderError })
    .optional(),
  WHATSAPP_TEMPLATE_LANGUAGE: z
    .string({ error: whatsappTemplateLanguageError })
    .regex(WHATSAPP_TEMPLATE_LANGUAGE_PATTERN, whatsappTemplateLanguageError)
    .refine(notPlaceholder, { error: stillPlaceholderError })
    .optional(),
};

export const REMINDER_ENV_KEYS = Object.keys(reminderEnvShape);

const serverEnvSchema = z.object({
  DATABASE_URL: z
    .string({ error: connectionUrlError })
    .refine(isPostgresConnectionString, { error: connectionUrlError })
    .refine(notDatabasePlaceholder, { error: stillPlaceholderError }),
  NODE_ENV: z.enum(["development", "production", "test"]).default("production"),
  CLERK_SECRET_KEY: z
    .string({ error: secretKeyError })
    .regex(CLERK_SECRET_KEY_PATTERN, secretKeyError)
    .refine(notPlaceholder, { error: stillPlaceholderError }),
  OWNER_EMAIL: z
    .string()
    .trim()
    .email({ error: "Must be the email address of the single owner" })
    .refine(notPlaceholder, { error: stillPlaceholderError }),
  ENABLE_BACKGROUND_JOBS: z
    .enum(["true", "false"], {
      error: 'Must be "true" or "false" when set',
    })
    .optional(),
  ...providerEnvShape,
  ...reminderEnvShape,
});

// Next.js inlines NEXT_PUBLIC_ variables into the client bundle at build time.
// ClerkProvider reads its publishable key from process.env itself, so the validated copy is
// only ever touched by server code, which keeps the build working with no .env present.
const clientEnvSchema = z.object({
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: z
    .string({ error: publishableKeyError })
    .regex(CLERK_PUBLISHABLE_KEY_PATTERN, publishableKeyError)
    .refine(notPlaceholder, { error: stillPlaceholderError }),
});

const envSchema = z.object({
  ...serverEnvSchema.shape,
  ...clientEnvSchema.shape,
});

export const VALIDATED_ENV_KEYS = Object.keys(envSchema.shape);

const clerkConfigProbeSchema = z.object({
  CLERK_SECRET_KEY: serverEnvSchema.shape.CLERK_SECRET_KEY,
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:
    clientEnvSchema.shape.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
});

// Safe non-throwing check so build-time prerenders and /sign-in never trigger EnvironmentError
// when Clerk credentials are absent or unedited placeholders.
export function isClerkConfigured(
  overrides?: Readonly<Record<string, string | undefined>>,
): boolean {
  return clerkConfigProbeSchema.safeParse(overrides ?? process.env).success;
}

// Read directly by @clerk/nextjs at runtime and documented in .env.example alongside envSchema keys.
export const CLERK_FRAMEWORK_ENV_KEYS = [
  "NEXT_PUBLIC_CLERK_KEYLESS_DISABLED",
  "NEXT_PUBLIC_CLERK_TELEMETRY_DISABLED",
  "NEXT_PUBLIC_CLERK_SIGN_IN_URL",
  "NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL",
  "NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL",
] as const;

export type Env = z.infer<typeof envSchema>;

let resolved: Env | undefined;

function readEnv(): Env {
  if (resolved) {
    return resolved;
  }

  const parsed = envSchema.safeParse(process.env);

  if (!parsed.success) {
    const details = z.prettifyError(parsed.error);
    throw new EnvironmentError(
      `Invalid environment variables. Copy .env.example to .env and fill in every value.\n${details}`,
    );
  }

  resolved = parsed.data;

  return resolved;
}

// Resolved on first read so a build without variables still succeeds, then fails loudly at runtime.
export const env: Env = new Proxy({} as Env, {
  get(target, property, receiver) {
    if (typeof property !== "string" || !(property in envSchema.shape)) {
      return Reflect.get(target, property, receiver);
    }

    return readEnv()[property as keyof Env];
  },
  has(target, property) {
    return typeof property === "string" && property in envSchema.shape;
  },
  // The three traps below delegate to a materialised snapshot so that key enumeration and
  // property reads either both work or both fail with the same EnvironmentError.
  ownKeys() {
    readEnv();

    return Object.keys(envSchema.shape);
  },
  getOwnPropertyDescriptor(target, property) {
    if (typeof property !== "string" || !(property in envSchema.shape)) {
      return Reflect.getOwnPropertyDescriptor(target, property);
    }

    return {
      value: readEnv()[property as keyof Env],
      enumerable: true,
      configurable: true,
      writable: false,
    };
  },
});

export type InAppSchedulerGate = {
  enabled: boolean;
  reason:
    | "non_node_runtime"
    | "build_phase"
    | "test_environment"
    | "disabled_by_env"
    | "enabled_by_env"
    | "development_default"
    | "production_default"
    | "non_production_default";
};

// Centralised runtime probe so src/instrumentation.ts never reads process.env directly.
export function readInAppSchedulerGate(
  overrides?: Readonly<Record<string, string | undefined>>,
): InAppSchedulerGate {
  const source = overrides ?? process.env;
  const runtime = source.NEXT_RUNTIME;

  if (runtime !== undefined && runtime !== "nodejs") {
    return { enabled: false, reason: "non_node_runtime" };
  }

  if (source.NEXT_PHASE === "phase-production-build") {
    return { enabled: false, reason: "build_phase" };
  }

  const explicit = source.ENABLE_BACKGROUND_JOBS?.trim().toLowerCase();

  if (explicit === "false") {
    return { enabled: false, reason: "disabled_by_env" };
  }

  const nodeEnv = source.NODE_ENV ?? "production";

  if (nodeEnv === "test" && explicit !== "true") {
    return { enabled: false, reason: "test_environment" };
  }

  if (explicit === "true") {
    return { enabled: true, reason: "enabled_by_env" };
  }

  if (nodeEnv === "development") {
    return { enabled: true, reason: "development_default" };
  }

  return nodeEnv === "production"
    ? { enabled: true, reason: "production_default" }
    : { enabled: false, reason: "non_production_default" };
}

export type IntegrationStatusSummary = {
  key: "stripe" | "razorpay" | "email_reminders" | "whatsapp_reminders";
  label: string;
  scope: string;
  configured: boolean;
};

// Summarises configured external credentials as booleans without exposing secret values.
export function readIntegrationStatusSummary(): IntegrationStatusSummary[] {
  const current = readEnv();

  return [
    {
      key: "stripe",
      label: "Stripe Hosted Checkout",
      scope: "International card checkout, webhooks, and refunds",
      configured: Boolean(
        current.STRIPE_SECRET_KEY &&
        current.STRIPE_WEBHOOK_SECRET &&
        current.APP_URL,
      ),
    },
    {
      key: "razorpay",
      label: "Razorpay Checkout",
      scope: "Domestic checkout modal, webhooks, and refunds",
      configured: Boolean(
        current.RAZORPAY_KEY_ID &&
        current.RAZORPAY_KEY_SECRET &&
        current.RAZORPAY_WEBHOOK_SECRET &&
        current.APP_URL,
      ),
    },
    {
      key: "email_reminders",
      label: "Resend Email Dispatch",
      scope: "24h & 2h transactional email reminders",
      configured: Boolean(
        current.RESEND_API_KEY && current.REMINDER_FROM_EMAIL,
      ),
    },
    {
      key: "whatsapp_reminders",
      label: "Meta WhatsApp Cloud",
      scope: "24h & 2h approved template reminders",
      configured: Boolean(
        current.WHATSAPP_ACCESS_TOKEN &&
        current.WHATSAPP_PHONE_NUMBER_ID &&
        current.WHATSAPP_TEMPLATE_NAME &&
        current.WHATSAPP_TEMPLATE_LANGUAGE,
      ),
    },
  ];
}
