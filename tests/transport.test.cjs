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

  it("answers a 4xx as a refusal, with the provider's own sentence", async () => {
    const scripted = createScriptedProvider();

    assert.equal(scripted.script("refused"), "refused");

    const result = await scripted.provider.createOrder(ORDER);

    assert.equal(result.ok, false);
    assert.equal(result.failure.reason, "refused");
    // The provider's description of what was wrong with the request, which is safe to show because it
    // describes the request and never the customer.
    assert.equal(result.failure.message, "The amount is below the minimum");
  });

  it("answers a 5xx as unavailable", async () => {
    const scripted = createScriptedProvider();

    assert.equal(scripted.script("unavailable"), "unavailable");

    const result = await scripted.provider.createOrder(ORDER);

    assert.equal(result.ok, false);
    assert.equal(result.failure.reason, "unavailable");
  });

  it("answers a body that is not the JSON it claimed to be as malformed", async () => {
    const scripted = createScriptedProvider();

    assert.equal(scripted.script("malformed"), "malformed");

    const result = await scripted.provider.createOrder(ORDER);

    assert.equal(result.ok, false);
    assert.equal(result.failure.reason, "malformed");
    // The shape that matters most in practice: a 200 from a proxy with an HTML page in it. The status
    // said success and the body said otherwise, and the body is the one that gets believed — or rather,
    // neither is, and the answer is that this application cannot read it.
    const [request] = scripted.transportRequests();

    assert.equal(request.headers.accept, "application/json");
  });

  it("answers a duplicate the provider refuses as a duplicate", async () => {
    const scripted = createScriptedProvider();

    assert.equal(scripted.script("duplicate"), "duplicate");

    const result = await scripted.provider.createOrder(ORDER);

    assert.equal(result.ok, false);
    assert.equal(
      result.failure.reason,
      "duplicate",
      "a provider saying 'you already asked for this' is a different fact from 'this request was wrong', and the ledger treats them differently",
    );
  });

  it("answers a provider that cannot be reached, and a status in no band", async () => {
    for (const shape of ["unreachable", "redirect", "informational"]) {
      const scripted = createScriptedProvider();

      scripted.script(shape);

      const result = await scripted.provider.createOrder(ORDER);

      assert.equal(result.ok, false, shape);
      assert.equal(
        result.failure.reason,
        REASON_FOR_SHAPE[shape],
        `${shape}: still one of the reasons this application has a sentence for`,
      );
      assert.ok(FAILURE_REASONS.includes(result.failure.reason));
    }

