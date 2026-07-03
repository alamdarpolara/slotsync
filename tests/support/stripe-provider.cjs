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
