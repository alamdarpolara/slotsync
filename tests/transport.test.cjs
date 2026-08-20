"use strict";

// The injected transport, the five shapes that arrive over it, and the five typed results that leave.
//
// Every case here runs against a provider built on a script rather than against the transport function
// alone, because the claim is not "callProvider maps a status" but "no provider call becomes a throw or a
// 500". The provider under test is `tests/support/scripted-provider.cjs`, which builds its request with
// `jsonRequest` and reads its answer with `readJson` exactly as the two real providers will in Prompts 26
// and 27; the script is the only thing that stands in for a network.

const assert = require("node:assert/strict");
const { afterEach, describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const {
  readSource,
  repoRelative,
  sourcesInSrc,
} = require("./support/sources.cjs");
const {
  API_URL,
  REASON_FOR_SHAPE,
  createScriptedProvider,
} = require("./support/scripted-provider.cjs");

const {
  callProvider,
  fetchTransport,
  formRequest,
  isTimeoutError,
  jsonRequest,
  readForm,
  readJson,
} = require("@/services/payments/transport");

const ORDER = {
  bookingId: "3f2b8c1e-6d4a-4f5b-9c2e-8a1d0e7f6b5c",
  amount: 120000,
  currency: "INR",
  description: "Haircut",
};

const FAILURE_REASONS = [
  "timeout",
  "refused",
  "unavailable",
  "malformed",
  "duplicate",
  "not_configured",
];

// The five shapes the transport maps, and the three more that arrive anyway and still have to be
// answered: a provider that cannot be reached at all, and two statuses in no band this application can
// act on. A sixth shape nobody mapped would be
// a throw, and a throw out of a server action is a 500 in front of a customer whose hold is still alive.
const SHAPES = [
  "timeout",
  "refused",
  "unavailable",
  "malformed",
  "duplicate",
  "unreachable",
  "redirect",
  "informational",
];

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("the shapes that arrive over an injected transport", () => {
  it("answers a timeout as a timeout", async () => {
    const scripted = createScriptedProvider();
    const reason = scripted.script("timeout");

    const result = await scripted.provider.createOrder(ORDER);

    assert.equal(reason, "timeout");
    assert.equal(result.ok, false);
    assert.equal(result.failure.reason, "timeout");
    // The provider did not answer in time is a fact about the provider. What it is not is a fact about
    // the customer, so the sentence says nothing about them and nothing about the request either.
    assert.ok(result.failure.message.includes("did not answer in time"));
  });

