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
