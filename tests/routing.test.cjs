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

    for (const currency of ["USD", "EUR", "JPY", "GBP", "AED", "CHF"]) {
      const selection = providerForCurrency(
        currency,
        unusedTransport().transport,
      );

      assert.equal(selection.ok, true, currency);
      assert.equal(
        selection.name,
        "stripe",
        `${currency} is not rupees, so it is Stripe's, and no third branch exists`,
      );
      assert.equal(selection.provider.name, "stripe", currency);
    }
  });

  it("decides a lowercase or padded code the same as its trimmed form", () => {
    // `services.currency` is char(3) and Postgres pads a shorter value, so a two-letter code arrives
    // with a trailing space rather than arriving short; and the two providers disagree about case. The
    // fold happens once, here, so neither provider has to defend against either.
    for (const [variant, canonical] of [
      ["inr", "INR"],
      [" INR", "INR"],
      ["INR ", "INR"],
      ["Inr", "INR"],
      ["usd", "USD"],
      ["eur ", "EUR"],
    ]) {
      const folded = providerForCurrency(variant, unusedTransport().transport);
      const plain = providerForCurrency(canonical, unusedTransport().transport);

      assert.equal(folded.ok, plain.ok, `${variant} against ${canonical}`);
      assert.equal(folded.name, plain.name, `${variant} against ${canonical}`);
    }
  });

  it("does not guess a third letter for a two-letter code", () => {
    // char(3) pads, so `"IN "` is what a two-letter rupee code looks like coming out of the database.
    // Trimmed it is `"IN"`, and `"IN"` is not `"INR"`: the decision has to be the same as for any other
    // code Stripe cannot charge, not a repair of what somebody probably meant.
    const padded = providerForCurrency("IN ", unusedTransport().transport);
    const trimmed = providerForCurrency("IN", unusedTransport().transport);
    const rupees = providerForCurrency("INR", unusedTransport().transport);

    assert.equal(padded.ok, false, JSON.stringify(padded));
    assert.equal(padded.name, undefined);
    assert.deepEqual(
      padded,
      trimmed,
      "the padded form and its trimmed form are one decision",
    );
    assert.notEqual(rupees.ok, false, "and neither is INR");
    assert.equal(rupees.name, "razorpay");
  });

  it("answers a currency nobody can charge with a typed refusal, and touches no transport", () => {
    for (const currency of ["XYZ", "QQQ", "", "   ", "INRR", "DOLLARS"]) {
      const spy = unusedTransport();
      const selection = providerForCurrency(currency, spy.transport);

      assert.equal(selection.ok, false, `${currency} should be refused`);
      assert.equal(
        selection.failure.reason,
        "refused",
        `${currency}: a refusal and not a throw, because every way a provider can say no is something a customer has to be able to recover from`,
      );
      assert.deepEqual(
        spy.calls,
        [],
        `${currency}: nothing was sent, so no provider is left holding an order for a charge that could never have been made`,
      );
      assert.equal(selection.provider, undefined, currency);
      assert.equal(selection.name, undefined, currency);

      // The sentence describes the request — the code and the provider asked — and never the customer,
      // which is what makes it as safe to show as a provider's own refusal is.
      assert.ok(selection.failure.message.length > 0, currency);
      assert.ok(
        selection.failure.message.includes("Stripe"),
        `${currency}: the sentence says which provider was asked: ${selection.failure.message}`,
      );
      for (const secret of Object.values(PROVIDER_VARIABLES)) {
        assert.ok(
          !selection.failure.message.includes(secret),
          `${currency}: a credential in a refusal is a credential in a log and on a page`,
        );
      }
    }
  });

  it("asks the provider rather than a catalogue kept beside the router", () => {
    // The router's only currency literal is the routing key. What a provider will charge is the
    // provider's own answer: Razorpay's supported list is one entry long and lives in its module, and
    // Stripe's is whatever this runtime's `Intl` says. Neither is repeated here, so a code `Intl`
    // learns later is chargeable the day it does with no edit to this file.
    const source = readSource(join(ROOT, ROUTING_FILE));
    const literals = [...source.matchAll(/"([A-Z]{3})"/g)].map((m) => m[1]);

    assert.deepEqual(
      [...new Set(literals)],
      ["INR"],
      "the only three-letter literal in the router is the routing key",
    );
    assert.ok(
      source.includes("provider.supportsCurrency(folded)"),
      "the question is put to the provider",
    );
  });

  it("constructs the stored provider directly by name without consulting currency or touching a transport", () => {
    for (const name of ["razorpay", "stripe"]) {
      const spy = unusedTransport();
      const selection = providerForName(name, spy.transport);

      assert.equal(selection.ok, true, name);
      assert.equal(selection.name, name);
      assert.equal(selection.provider.name, name);
      assert.deepEqual(spy.calls, []);
    }

    const unknownSpy = unusedTransport();
    const refused = providerForName("paypal", unknownSpy.transport);

    assert.equal(refused.ok, false);
    assert.equal(refused.failure.reason, "refused");
    assert.deepEqual(unknownSpy.calls, []);
  });
});

describe("a provider that is not configured", () => {
  const EMPTY_ENV = join(
    mkdtempSync(join(tmpdir(), "routing-env-")),
    "empty.env",
  );

  writeFileSync(EMPTY_ENV, "");

  const NAMES = Object.keys(PROVIDER_VARIABLES);

  const PROBE = `
require("./tests/support/load-typescript.cjs").install();
const { providerForCurrency, providerForName } = require("@/services/payments/routing");
const out = { byCurrency: [], byName: [] };
for (const currency of ${JSON.stringify(["INR", "USD"])}) {
  try {
    const selection = providerForCurrency(currency, async () => ({ status: 200, body: "{}" }));
    out.byCurrency.push({ currency, ok: selection.ok, failure: selection.failure ?? null });
  } catch (error) {
    out.byCurrency.push({ currency, threw: error instanceof Error ? error.name : String(error), message: String(error && error.message) });
  }
}
for (const name of ${JSON.stringify(["razorpay", "stripe"])}) {
  try {
    const selection = providerForName(name, async () => ({ status: 200, body: "{}" }));
    out.byName.push({ name, ok: selection.ok, failure: selection.failure ?? null });
  } catch (error) {
    out.byName.push({ name, threw: error instanceof Error ? error.name : String(error), message: String(error && error.message) });
  }
}
process.stdout.write(JSON.stringify(out));
`;

  // The suite's own environment minus the six, plus whatever a case supplies. NODE_OPTIONS goes too, so
  // nothing injected from outside can hand the child a variable this file is claiming is absent — and the
  // two real Stripe test keys in `.env` are deleted here rather than inherited.
  function probeWith(present) {
    const childEnv = { ...process.env };

    for (const name of NAMES) {
      delete childEnv[name];
    }

    delete childEnv.NODE_OPTIONS;
    Object.assign(childEnv, present);

    const run = spawnSync(
      process.execPath,
      [`--env-file=${EMPTY_ENV}`, "-e", PROBE],
      {
        cwd: ROOT,
        env: childEnv,
        encoding: "utf8",
      },
    );

    return {
      status: run.status,
      stderr: run.stderr ?? "",
      answer: () => JSON.parse(run.stdout || '{"byCurrency":[],"byName":[]}'),
    };
  }

  it("answers not_configured instead of throwing, and names the variable", () => {
    // Routing is the one place that constructs a provider, so it is the one place that catches the only
    // throw in the provider layer. A missing credential is a deployment fault rather than something a
    // customer caused, and nothing downstream ever sees the exception.
    const none = probeWith({});
    const { byCurrency, byName } = none.answer();

    assert.equal(none.status, 0, none.stderr);
    assert.equal(byCurrency.length, 2, none.stderr);
    assert.equal(byName.length, 2, none.stderr);

    for (const entry of byCurrency) {
      assert.equal(
        entry.threw,
        undefined,
        `nothing threw for ${entry.currency}: ${entry.message}`,
      );
      assert.equal(entry.ok, false, entry.currency);
      assert.equal(entry.failure.reason, "not_configured", entry.currency);
      assert.ok(entry.failure.message.length > 0, entry.currency);
      // One clear sentence per missing variable, naming it and never a value.
      assert.equal(
        entry.failure.message.split("\n").length,
        1,
        entry.failure.message,
      );
      assert.match(
        entry.failure.message,
        entry.currency === "INR" ? /RAZORPAY_KEY_ID/ : /STRIPE_SECRET_KEY/,
        entry.failure.message,
      );
    }

    for (const entry of byName) {
      assert.equal(
        entry.threw,
        undefined,
        `nothing threw for ${entry.name}: ${entry.message}`,
      );
      assert.equal(entry.ok, false, entry.name);
      assert.equal(entry.failure.reason, "not_configured", entry.name);
      assert.equal(
        entry.failure.message.split("\n").length,
        1,
        entry.failure.message,
      );
      assert.match(
        entry.failure.message,
        entry.name === "razorpay" ? /RAZORPAY_KEY_ID/ : /STRIPE_SECRET_KEY/,
        entry.failure.message,
      );
    }
  });

  it("routes as soon as the credentials for the chosen provider are present", () => {
    // Only Stripe's are set, so rupees are still refused while dollars are not: the refusal is about the
    // provider that was chosen, not about the environment as a whole.
    const stripeOnly = probeWith({
      STRIPE_SECRET_KEY: PROVIDER_VARIABLES.STRIPE_SECRET_KEY,
      STRIPE_WEBHOOK_SECRET: PROVIDER_VARIABLES.STRIPE_WEBHOOK_SECRET,
      APP_URL: PROVIDER_VARIABLES.APP_URL,
    });
    const { byCurrency: answer, byName: answerByName } = stripeOnly.answer();

    assert.equal(stripeOnly.status, 0, stripeOnly.stderr);
    assert.equal(
      answer[0].failure.reason,
      "not_configured",
      "rupees need Razorpay's key id",
    );
    assert.match(answer[0].failure.message, /RAZORPAY_KEY_ID/);
    assert.equal(answer[1].ok, true, JSON.stringify(answer[1]));
    assert.equal(answerByName[0].failure.reason, "not_configured");
    assert.equal(answerByName[1].ok, true);

    const razorpayOnly = probeWith({
      RAZORPAY_KEY_ID: PROVIDER_VARIABLES.RAZORPAY_KEY_ID,
      RAZORPAY_KEY_SECRET: PROVIDER_VARIABLES.RAZORPAY_KEY_SECRET,
      RAZORPAY_WEBHOOK_SECRET: PROVIDER_VARIABLES.RAZORPAY_WEBHOOK_SECRET,
    });
    const { byCurrency: second, byName: secondByName } = razorpayOnly.answer();

    assert.equal(second[0].ok, true, JSON.stringify(second[0]));
    assert.equal(
      second[1].failure.reason,
      "not_configured",
      "dollars need Stripe's secret key",
    );
    assert.match(second[1].failure.message, /STRIPE_SECRET_KEY/);
    assert.equal(secondByName[0].ok, true);
    assert.equal(secondByName[1].failure.reason, "not_configured");
  });
});

describe("what this module exports, and what only it may know", () => {
  it("exports two functions and one type", () => {
    assert.deepEqual(Object.keys(routingModule).sort(), [
      "providerForCurrency",
      "providerForName",
    ]);
    assert.equal(typeof providerForCurrency, "function");
    assert.equal(typeof providerForName, "function");
  });

  it("is the only file that chooses between the two providers", () => {
    const choosers = [];

    for (const absolute of sourcesInSrc()) {
      const relative = repoRelative(absolute);
      // Comments stripped, because `razorpay.ts` and `stripe.ts` each name the other in prose — to say
      // why their staleness windows differ, and why an event is deliberately unrecognised. Prose about
      // the other provider is not a second copy of the rule, and counting it would make this case fail on
      // the sentences that explain it.
      const code = stripComments(readSource(absolute)).toLowerCase();

      if (code.includes("razorpay") && code.includes("stripe")) {
        choosers.push(relative);
      }
    }

    assert.deepEqual(
      choosers.sort(),
      [...DECLARES_BOTH, ROUTING_FILE].sort(),
      "the five that declare the two providers, and the one that chooses between them",
    );

    // The rule itself, so the list above is about a decision and not about two words appearing together.
    // The rupee literal is in exactly three files under src/ and each has one job: this one chooses a
    // provider by currency, `razorpay.ts` declares what Razorpay supports, and `fake.ts` gives the
    // in-memory double the same capability so the default suite exercises both branches. A fourth place
    // that names rupees is a fourth place the rule has been re-derived, and it fails here naming the file.
    const namesRupees = [];

    for (const absolute of sourcesInSrc()) {
      if (stripComments(readSource(absolute)).includes('"INR"')) {
        namesRupees.push(repoRelative(absolute));
      }
    }

    assert.deepEqual(namesRupees.sort(), [
      "src/config/booking.ts",
      `${PROVIDER_DIRECTORY}fake.ts`,
      `${PROVIDER_DIRECTORY}razorpay.ts`,
      ROUTING_FILE,
    ]);

    // The four that declare the providers — the environment schema, the configuration, the ledger's enum
    // and the interface — name no currency at all, because a file that declares *what exists* has no
    // business deciding *what is chargeable*.
    for (const relative of DECLARES_BOTH.filter(
      (f) => f !== `${PROVIDER_DIRECTORY}fake.ts`,
    )) {
      assert.ok(
        !stripComments(readSource(join(ROOT, relative))).includes('"INR"'),
        `${relative} declares the providers and must not re-derive which one charges rupees`,
      );
    }

    const routing = stripComments(readSource(join(ROOT, ROUTING_FILE)));

    assert.ok(routing.includes('"INR"'));
    assert.ok(routing.includes('"razorpay"'));
    assert.ok(routing.includes('"stripe"'));
  });
});
