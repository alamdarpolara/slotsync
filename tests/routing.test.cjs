"use strict";

// The routing rule: which provider charges which currency, and the refusal that happens before any
// order exists.
//
// Three things are worth proving here and nowhere else. That the rule is one line and is asked *of the
// provider* rather than answered from a catalogue kept beside it. That a currency nobody can charge is
// refused before a transport is touched, so no provider is left holding an order for a charge that could
// never have been made. And that this file is the only place in `src/` that chooses between the two,
// because a rule re-derived somewhere else is a rule that drifts.
//
// No case reaches a network. The credentials below are the same obviously-fake values the two provider
// support modules assign, repeated here so this file can be read on its own; they are assigned before
// anything touches `env`, which memoises on first access.

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { mkdtempSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const {
  readSource,
  repoRelative,
  sourcesInSrc,
  stripComments,
} = require("./support/sources.cjs");

const PROVIDER_VARIABLES = {
  STRIPE_SECRET_KEY: "sk_test_RoutingSecretKey",
  STRIPE_WEBHOOK_SECRET: "whsec_RoutingSigningSecret",
  RAZORPAY_KEY_ID: "rzp_test_RoutingKeyId",
  RAZORPAY_KEY_SECRET: "routing_key_secret_not_a_credential",
  RAZORPAY_WEBHOOK_SECRET: "routing_webhook_secret_not_a_credential",
  APP_URL: "https://routing.slotsync.example",
};

Object.assign(process.env, PROVIDER_VARIABLES);

const {
  providerForCurrency,
  providerForName,
} = require("@/services/payments/routing");
const routingModule = require("@/services/payments/routing");

const ROOT = join(__dirname, "..");
const PROVIDER_DIRECTORY = "src/services/payments/";
const ROUTING_FILE = `${PROVIDER_DIRECTORY}routing.ts`;

// The five files that name both providers because declaring them is their job: the environment schema,
// the provider configuration, the ledger's enum, the interface, and the fake that is constructed AS one
// of the two. Routing is the sixth, and the only one that *chooses*.
const DECLARES_BOTH = [
  "src/config/env.ts",
  "src/config/payments.ts",
  "src/db/schema/payments.ts",
  `${PROVIDER_DIRECTORY}fake.ts`,
  `${PROVIDER_DIRECTORY}provider.ts`,
];

// A transport that fails the case if anything calls it. Routing never sends anything — it chooses a
// provider and asks it a question it can answer from values in hand — so this stays empty on every path.
function unusedTransport() {
  const calls = [];

  return {
    calls,
    transport: (request) => {
      calls.push(request);

      return Promise.resolve({ status: 200, body: "{}" });
    },
  };
}

describe("the routing rule", () => {
  it("sends rupees to Razorpay and everything else to Stripe", () => {
    const rupees = providerForCurrency("INR", unusedTransport().transport);

    assert.equal(rupees.ok, true, JSON.stringify(rupees));
    assert.equal(rupees.name, "razorpay");
    assert.equal(
      rupees.provider.name,
      "razorpay",
      "the name and the provider agree",
    );

