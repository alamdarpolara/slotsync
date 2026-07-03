"use strict";

// `StripeProvider` on a scripted transport, plus the six categories of delivery its own verification has
// to accept and refuse, built in Stripe's real wire shape.
//
// The credentials are obviously fake and are **assigned rather than defaulted**, so this file behaves the
// same on a machine whose `.env` holds real Stripe test keys and on one that holds none. A test that used
// the machine's own keys would be a test that only passed for one operator, and would put a real
// credential one careless assertion message away from a log.

const { createHmac } = require("node:crypto");

const {
  STRIPE_SIGNATURE_HEADER,
  createStripeProvider,
} = require("@/services/payments/stripe");
const { readForm } = require("@/services/payments/transport");

const { createProviderScript } = require("./provider-script.cjs");

const SECRET_KEY = "sk_test_ScriptedSecretKey";
const WEBHOOK_SECRET = "whsec_ScriptedSigningSecret";
const APP_URL = "https://scripted.slotsync.example";

// A fixed instant, so `expires_at` is exactly the floor above a known time and a case can assert the
// number rather than a range.
const PINNED_NOW = new Date("2027-06-15T10:00:00.000Z");

process.env.STRIPE_SECRET_KEY = SECRET_KEY;
process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
process.env.APP_URL = APP_URL;

const SESSION_ID = "cs_test_contract_one";
const PAYMENT_ID = "pi_scripted_one";
const REFUND_ID = "re_scripted_one";

// The facts a completed delivery carries. The currency is uppercase because that is what the provider
// folds it to, while the wire body carries it lowercase — so the fixture asserts the fold rather than
// assuming it.
const COMPLETED_FACTS = {
  providerEventId: "evt_scripted_one",
  providerPaymentId: PAYMENT_ID,
  eventType: "checkout.session.completed",
  kind: "captured",
  providerOrderId: SESSION_ID,
  amount: 120000,
  currency: "USD",
};

const REFUNDED_FACTS = {
  providerEventId: "evt_scripted_refund_settled",
  eventType: "refund.created",
  kind: "refunded",
  providerPaymentId: PAYMENT_ID,
  providerRefundId: REFUND_ID,
  amount: 120000,
  currency: "USD",
};

const REFUND_FAILED_FACTS = {
  providerEventId: "evt_scripted_refund_failed",
  eventType: "refund.failed",
  kind: "refund_failed",
  providerPaymentId: PAYMENT_ID,
  providerRefundId: REFUND_ID,
  amount: 120000,
  currency: "USD",
};
