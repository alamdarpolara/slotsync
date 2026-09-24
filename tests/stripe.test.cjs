"use strict";

// Stripe Checkout Sessions, proved without touching Stripe.
//
// The contract in `tests/provider-contract.test.cjs` runs against `StripeProvider` on a scripted
// transport, so the fifteen cases there are also cases about this module. What is here is everything the
// contract cannot say: the exact bytes of a form-encoded request, the exact rules of `Stripe-Signature`,
// the fact that no browser-side Stripe exists anywhere in this repository, and that a variable supplied
// and unused stays unused.
//
// No case reaches a network and no case reads a credential from the machine: the three variables are
// assigned in `tests/support/stripe-provider.cjs` to values that are obviously fake, which also means
// nothing here can put a real test key from `.env` into an assertion message.

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
