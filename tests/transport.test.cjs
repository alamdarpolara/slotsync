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

    // Told apart from a timeout on purpose: a provider that gave up being waited for is worth retrying
    // immediately, and one that refused the connection is worth waiting a moment for.
    assert.equal(REASON_FOR_SHAPE.timeout, "timeout");
    assert.equal(REASON_FOR_SHAPE.unreachable, "unavailable");
    assert.notEqual(REASON_FOR_SHAPE.timeout, REASON_FOR_SHAPE.unreachable);
  });

  it("answers every shape rather than throwing any of them", async () => {
    for (const shape of SHAPES) {
      const scripted = createScriptedProvider();

      scripted.script(shape);

      // doesNotReject is the whole claim: an expected condition on the way to a payment is answered, so
      // the server action has nothing unhandled to turn into a 500. It resolves to undefined rather than
      // to the value, so the promise is awaited again for the assertions that follow.
      const pending = scripted.provider.createOrder(ORDER);

      await assert.doesNotReject(
        () => pending,
        `${shape} must be answered, not thrown`,
      );

      const result = await pending;

      assert.equal(result.ok, false, shape);
      assert.equal(typeof result.failure.reason, "string");
      assert.ok(
        FAILURE_REASONS.includes(result.failure.reason),
        `${shape}: ${result.failure.reason} is not a reason this application knows`,
      );
      assert.equal(typeof result.failure.message, "string");
      assert.ok(result.failure.message.length > 0, shape);
    }
  });

  it("answers a missing credential without building a request at all", async () => {
    const scripted = createScriptedProvider();

    scripted.failWith({
      reason: "not_configured",
      message: "SCRIPTED_SECRET_KEY is not set",
    });

    const result = await scripted.provider.createOrder(ORDER);

    assert.equal(result.ok, false);
    assert.equal(result.failure.reason, "not_configured");
    assert.equal(
      scripted.transportRequests().length,
      0,
      "a provider with no credential never reaches a network, so the refusal names the variable and costs nothing",
    );
    // The sentence names the variable and never its value.
    assert.ok(result.failure.message.includes("SCRIPTED_SECRET_KEY"));
  });

  it("never puts a response body into a message by itself", async () => {
    // A provider's error body can carry a customer's email address or card details, and a message is
    // something that gets logged. callProvider interpolates a status and nothing else; the sentence a
    // provider chooses to show is that provider module's decision, made with its own vocabulary.
    const body = JSON.stringify({
      error: { description: "customer@example.com was declined" },
    });
    const call = await callProvider(
      async () => ({ status: 402, body }),
      jsonRequest({ url: API_URL, value: { amount: 1 } }),
      { read: () => ({}) },
    );

    assert.equal(call.ok, false);
    assert.equal(call.failure.reason, "refused");
    assert.equal(
      call.failure.message,
      "The provider refused the request (402)",
      "the default names the status and not the body",
    );
    assert.ok(!call.failure.message.includes("@"));
  });
});

describe("the request a provider builds", () => {
  it("claims the shape it serialises, and cannot claim another", async () => {
    const scripted = createScriptedProvider();

    await scripted.provider.createOrder(ORDER);

    const [request] = scripted.transportRequests();

    assert.equal(request.method, "POST");
    assert.equal(request.url, API_URL);
    assert.equal(request.headers["content-type"], "application/json");
    assert.deepEqual(Object.keys(readJson(request.body)).sort(), [
      "__redirect",
      "amount",
      "currency",
      "notes",
      "receipt",
    ]);
    assert.equal(readJson(request.body).amount, ORDER.amount);
    // The booking's own identifier is what travels as the provider's reference, which is what makes a
    // delivery about it findable later.
    assert.equal(readJson(request.body).receipt, ORDER.bookingId);
  });

  it("lowercases a header name a caller typed another way", () => {
    const request = jsonRequest({
      url: API_URL,
      value: {},
      headers: { "Content-Type": "text/plain", Authorization: "Basic x" },
    });

    // One content type, and the claimed one: a body serialised as JSON and described as text is the
    // malformed shape arriving from our own side, which is the one thing a builder can prevent.
    assert.deepEqual(Object.keys(request.headers).sort(), [
      "accept",
      "authorization",
      "content-type",
    ]);
    assert.equal(request.headers["content-type"], "application/json");
  });

  it("drops an absent form field rather than sending it empty", () => {
    const request = formRequest({
      url: API_URL,
      fields: {
        amount: 120000,
        currency: "inr",
        "customer[email]": undefined,
        success_url: "https://slotsync.example/returned",
      },
    });

    assert.equal(
      request.headers["content-type"],
      "application/x-www-form-urlencoded",
    );

    const sent = readForm(request.body);

    assert.deepEqual(Object.keys(sent).sort(), [
      "amount",
      "currency",
      "success_url",
    ]);
    assert.equal(sent.amount, "120000");
    // To a provider an empty string is a value and a missing field is not, and a session created with an
    // empty customer email is a session that cannot send its receipt.
    assert.ok(!request.body.includes("customer"));
  });
});

describe("the two body readers", () => {
  it("reads JSON, and refuses what is not an object", () => {
    assert.deepEqual(readJson('{"id":"order_1"}'), { id: "order_1" });
    assert.equal(readJson("<html></html>"), undefined);
    assert.equal(readJson(""), undefined);
    // A list is not the object an order answer is, and reading one as an empty record would report a
    // missing field where the real fact is a different shape entirely.
    assert.equal(readJson("[1,2,3]"), undefined);
    assert.equal(readJson("null"), undefined);
    assert.equal(readJson('"order_1"'), undefined);
  });

  it("reads a form, and refuses what is not one", () => {
    assert.deepEqual(readForm("a=1&b=two"), { a: "1", b: "two" });
    assert.deepEqual(readForm("email=a%40b.example"), { email: "a@b.example" });
    // URLSearchParams reads almost anything as a field, so the check is that every segment carries an
    // `=` — which is what tells a form from a JSON body that arrived where a form was claimed.
    assert.equal(readForm('{"a":1}'), undefined);
    assert.equal(readForm("hello"), undefined);
    assert.equal(readForm(""), undefined);
  });

  it("recognises a timeout by what the platform throws", () => {
    const timeout = new Error("aborted");

    timeout.name = "TimeoutError";

    const abort = new Error("aborted");

    abort.name = "AbortError";

    const refused = new Error("fetch failed");

    refused.cause = { code: "ECONNREFUSED" };

    assert.equal(isTimeoutError(timeout), true);
    assert.equal(isTimeoutError(abort), true);
    assert.equal(isTimeoutError({ code: "ETIMEDOUT" }), true);
    assert.equal(isTimeoutError(refused), false);
    assert.equal(isTimeoutError(new Error("no")), false);
    // Not `instanceof Error`, because an injected transport can reject with anything and a rejection this
    // module failed to recognise would arrive at a caller as the throw it was promised would not happen.
    assert.equal(isTimeoutError(undefined), false);
    assert.equal(isTimeoutError(null), false);
    assert.equal(isTimeoutError("timeout"), false);
  });

  it("answers a reader that throws as malformed", async () => {
    // A reader is provider-module code parsing somebody else's bytes, and a throw from it would be the
    // one way callProvider could break its own promise.
    const call = await callProvider(
      async () => ({ status: 200, body: "{}" }),
      jsonRequest({ url: API_URL, value: {} }),
      {
        read() {
          throw new Error("the reader blew up");
        },
      },
    );

    assert.equal(call.ok, false);
    assert.equal(call.failure.reason, "malformed");
  });
});

describe("the production transport", () => {
  it("hands fetch the request it was given and reads the answer back", async () => {
    const seen = [];

    globalThis.fetch = async (url, init) => {
      seen.push({ url, init });

      return { status: 201, text: async () => '{"id":"order_real_1"}' };
    };

    const response = await fetchTransport(
      jsonRequest({ url: API_URL, value: { amount: 1 }, timeoutMs: 50 }),
    );

    assert.equal(response.status, 201);
    assert.equal(response.body, '{"id":"order_real_1"}');
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url, API_URL);
    assert.equal(seen[0].init.method, "POST");
    assert.equal(seen[0].init.headers["content-type"], "application/json");
    assert.equal(seen[0].init.body, '{"amount":1}');
    assert.ok(seen[0].init.signal instanceof AbortSignal);
    // Never follow a redirect: a provider API answering 3xx is answering something nobody asked for, and
    // the default would resend a POST as a GET on the way there — which is how an order request becomes a
    // lookup of an order that was never created.
    assert.equal(seen[0].init.redirect, "error");
  });

  it("asks the transport once, because a retry here would be a second order", async () => {
    let calls = 0;
    const call = await callProvider(
      async () => {
        calls += 1;

        return { status: 503, body: "" };
      },
      jsonRequest({ url: API_URL, value: {} }),
      { read: () => ({}) },
    );

    assert.equal(call.ok, false);
    assert.equal(calls, 1);
    assert.equal(
      call.failure.reason,
      "unavailable",
      "retrying is the customer's click and the pay step's decision, not something a transport does quietly",
    );
  });
});

describe("the transport was the only seam", () => {
  it("reached no network to produce any of these results", async () => {
    // The sandbox does have egress, so this is a real assertion and not a formality: api.stripe.com
    // answered 404 and api.razorpay.com answered 401 this session with no credentials sent.
    const attempted = [];

    globalThis.fetch = async (url) => {
      attempted.push(String(url));

      throw new Error("a test reached the network");
    };

    for (const shape of SHAPES) {
      const scripted = createScriptedProvider();

      scripted.script(shape);
      await scripted.provider.createOrder(ORDER);
    }

    // And a success, which is the shape most likely to have been served from somewhere real.
    const scripted = createScriptedProvider();

    await scripted.provider.createOrder(ORDER);

    assert.deepEqual(
      attempted,
      [],
      "every result above came from a script, so the suite cannot fail on somebody else's outage",
    );
  });

  it("is the only file in src/ that mentions a way out to a network", () => {
    // The case that fails if a provider module grows its own fetch, which is the one way this
    // architecture quietly stops being one.
    // A bare word matches prose, and four files under src/ say "got" in a comment — so the patterns look
    // for a call and for a module specifier, which is what a way out to a network actually is.
    const WAYS_OUT = [
      /\bfetch\s*\(/,
      /XMLHttpRequest/,
      /(?:from|require\()\s*["'](?:node:https?|undici|axios|got|node-fetch)["']/,
    ];
    const TRANSPORT = "src/services/payments/transport.ts";
    const offenders = [];

    for (const absolute of sourcesInSrc()) {
      const relative = repoRelative(absolute);
      const source = readSource(absolute);

      for (const pattern of WAYS_OUT) {
        if (pattern.test(source)) {
          offenders.push(`${relative} (${pattern.source})`);
        }
      }
    }

    assert.deepEqual(
      offenders.filter((entry) => !entry.startsWith(`${TRANSPORT} `)),
      [],
      "a network call outside the transport means a provider module owns its own wire format",
    );
    assert.ok(
      offenders.some((entry) => entry.startsWith(`${TRANSPORT} `)),
      "the transport itself does call fetch, or this scan is proving nothing",
    );
  });
});
