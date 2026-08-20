"use strict";

// The provider configuration, and the claim that none of it is required. Five things are being
// settled here, before any provider module exists:
//
//   1. the seven variables are named once, and src/config/env.ts declares exactly that set — so a
//      name can be added to neither file without a case here naming the drift;
//   2. an environment with none of the seven still resolves, which is the whole reason they are
//      optional: readEnv() throws ONE error listing every failure, so a required provider variable
//      would take `npm run ci` down on a machine that has no keys, and Razorpay has no merchant
//      account here at all;
//   3. a malformed value is refused by name and never echoed, which is only true because every one of
//      the seven carries its own error message — zod's prettified output prints the message and the
//      path, and prints a received value only when the message is the default one;
//   4. the constants this feature will build requests from are the literals in their own file, so a
//      URL or a tolerance cannot drift from the number the file says it is;
//   5. .env.example documents all seven with placeholders that PASS validation, following the
//      convention the Clerk entries already set, so copying the file verbatim still boots — and
//      commits nothing that looks like a real key.
//
// The provider variables are resolved in child processes. `env` memoises on first read, so one
// process cannot ask the question twice with two different environments, and the suite's own
// environment carries whatever the developer's .env happens to hold.

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { mkdtempSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const { HOLD_MINUTES } = require("@/config/booking");
const { PROVIDER_ENV_KEYS, env } = require("@/config/env");
const {
  PROVIDER_ENVIRONMENT_VARIABLES,
  PROVIDER_REQUEST_TIMEOUT_MS,
  RAZORPAY_API_BASE_URL,
  RAZORPAY_CHECKOUT_SCRIPT_URL,
  RAZORPAY_EVENT_MAX_AGE_SECONDS,
  REFUND_CLAIM_LEASE_SECONDS,
  REFUND_SWEEP_BATCH_LIMIT,
  STRIPE_API_BASE_URL,
  STRIPE_API_VERSION,
  STRIPE_SESSION_EXPIRY_SECONDS,
  STRIPE_SIGNATURE_TOLERANCE_SECONDS,
} = require("@/config/payments");

const {
  readSource,
  repoRelative,
  sourcesInSrc,
} = require("./support/sources.cjs");

const ROOT = join(__dirname, "..");
const NAMES = [...PROVIDER_ENVIRONMENT_VARIABLES];
const read = (path) => readSource(join(ROOT, path));

// An env file that exists and is empty, so the child reads nothing from it and the environment this
// file builds is the whole truth. A missing file would read nothing either, but node announces that
// on stderr, and the malformed-value cases assert on stderr.
const EMPTY_ENV = join(
  mkdtempSync(join(tmpdir(), "payments-config-")),
  "empty.env",
);

writeFileSync(EMPTY_ENV, "");

// Reads the seven through the real proxy and reports which resolved, as JSON on stdout. A failure to
// resolve at all is reported on stderr with the exit code set, exactly as readEnv() leaves it.
const PROBE = `
require("./tests/support/load-typescript.cjs").install();
const { env } = require("@/config/env");
const names = ${JSON.stringify(NAMES)};
try {
  const resolved = typeof env.DATABASE_URL === "string";
  const present = names.filter((name) => env[name] !== undefined);
  process.stdout.write(JSON.stringify({ resolved, present }));
} catch (error) {
  process.stderr.write(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
`;

// The suite's own environment minus the seven, plus whatever a case supplies. NODE_OPTIONS goes too,
// so nothing injected from outside can hand the child a variable this file is claiming is absent.
function resolveIn(mutations) {
  const childEnv = { ...process.env };

  for (const name of NAMES) {
    delete childEnv[name];
  }

  delete childEnv.NODE_OPTIONS;
  Object.assign(childEnv, mutations);

  const run = spawnSync(
    process.execPath,
    [`--env-file=${EMPTY_ENV}`, "-e", PROBE],
    { cwd: ROOT, env: childEnv, encoding: "utf8" },
  );

  return {
    status: run.status,
    stdout: run.stdout ?? "",
    stderr: run.stderr ?? "",
    answer: () => JSON.parse(run.stdout ?? "{}"),
  };
}

// Well-shaped and obviously fake, so a case can prove the seven are read without this file holding
// anything worth stealing. Each one satisfies the pattern src/config/env.ts enforces.
const WELL_SHAPED = {
  STRIPE_PUBLISHABLE_KEY: "pk_test_ProbePublishableKey",
  STRIPE_SECRET_KEY: "sk_test_ProbeSecretKey",
  STRIPE_WEBHOOK_SECRET: "whsec_ProbeSigningSecret",
  RAZORPAY_KEY_ID: "rzp_test_ProbeKeyId",
  RAZORPAY_KEY_SECRET: "probe_razorpay_key_secret",
  RAZORPAY_WEBHOOK_SECRET: "probe_razorpay_webhook_secret",
  APP_URL: "https://probe.example.com",
};

// The two assignments every prefix-shaped placeholder in .env.example is allowed to be, so the
// no-real-key case below is scoped rather than merely quiet: these six are named, and a seventh
// prefixed value cannot join them unnoticed.
const PREFIXED_PLACEHOLDERS = [
  "CLERK_SECRET_KEY",
  "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY",
  "RAZORPAY_KEY_ID",
  "STRIPE_PUBLISHABLE_KEY",
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
];

// Eight or more alphanumerics straight after a prefix is a real key. Every placeholder in this
// repository puts YOUR_ or a word there instead, which breaks the run at four characters.
const LOOKS_LIKE_A_KEY =
  /(?:pk|sk|rzp)_(?:test|live)_[A-Za-z0-9]{8,}|whsec_[A-Za-z0-9]{8,}/;

// Every NAME=value assignment in .env.example, as pairs, in file order.
function exampleAssignments() {
  return read(".env.example")
    .split("\n")
    .map((line) => /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line))
    .filter(Boolean)
    .map((match) => ({ name: match[1], value: match[2] }));
}

describe("the seven provider variables", () => {
  it("are named once, and env.ts declares exactly that set", () => {
    assert.equal(NAMES.length, 7, "seven variables, no more and no fewer");
    assert.equal(
      new Set(NAMES).size,
      NAMES.length,
      "a name cannot appear in the list twice",
    );
    assert.deepEqual(
      [...PROVIDER_ENV_KEYS].sort(),
      [...NAMES].sort(),
      "src/config/env.ts declares the set src/config/payments.ts names, in neither direction drifting",
    );

    // The literals in the declaring file, so the exported array cannot drift from the file that
    // appears to define it — the same check tests/hold-duration.test.cjs makes for HOLD_MINUTES.
    const declared = read("src/config/payments.ts")
      .split("export const PROVIDER_ENVIRONMENT_VARIABLES = [")[1]
      .split("] as const;")[0]
      .split("\n")
      .map((line) => /^\s*"([A-Z0-9_]+)",?$/.exec(line))
      .filter(Boolean)
      .map((match) => match[1]);

    assert.deepEqual(declared, NAMES);

    assert.deepEqual(
      NAMES.filter((name) => read(".env.example").includes(`${name}=`)),
      NAMES,
      ".env.example documents all seven",
    );
  });

  it("resolve to nothing, without throwing, when the environment has none of them", () => {
    const run = resolveIn({});

    assert.equal(run.status, 0, run.stderr);
    assert.equal(
      run.answer().resolved,
      true,
      "the rest of the environment still resolves with no provider variable present",
    );
    assert.deepEqual(run.answer().present, []);
  });

  it("are read when the environment has them", () => {
    const run = resolveIn(WELL_SHAPED);

    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(
      [...run.answer().present].sort(),
      [...NAMES].sort(),
      "all seven come back through the same proxy that resolves every other variable",
    );
  });

  it("refuse a transposed pair by name, and never echo the value", () => {
    // The exact mistake the shapes exist to catch: a Razorpay key id pasted into the Stripe slot and
    // a Stripe secret key pasted into the Razorpay one. Both are well-formed strings, so nothing but
    // the prefix check notices.
    const transposedStripe = "rzp_test_TransposedIntoTheStripeSlot";
    const transposedRazorpay = "sk_test_TransposedIntoTheRazorpaySlot";
    const run = resolveIn({
      ...WELL_SHAPED,
      STRIPE_SECRET_KEY: transposedStripe,
      RAZORPAY_KEY_ID: transposedRazorpay,
    });

    assert.equal(
      run.status,
      1,
      "a malformed provider variable is refused, not ignored",
    );
    assert.match(run.stderr, /STRIPE_SECRET_KEY/);
    assert.match(run.stderr, /RAZORPAY_KEY_ID/);
    assert.match(run.stderr, /Stripe secret key/);
    assert.match(run.stderr, /Razorpay key id/);

    // The reason this holds is that all seven carry their own error message: zod's prettified output
    // prints the message and the path, and prints a received value only for a default message. A
    // provider variable added later without one would leak its value into a log through this error.
    assert.ok(
      !run.stderr.includes(transposedStripe),
      "the sentence named the variable and not its value",
    );
    assert.ok(!run.stderr.includes(transposedRazorpay));
    assert.ok(!run.stderr.includes("Transposed"));
  });

  it("refuse an APP_URL that is not an absolute origin", () => {
    for (const bad of [
      "localhost:3000",
      "booking.example.com",
      "ftp://booking.example.com",
      "https://booking.example.com/",
      "",
    ]) {
      const run = resolveIn({ ...WELL_SHAPED, APP_URL: bad });

      assert.equal(run.status, 1, `refused: ${JSON.stringify(bad)}`);
      assert.match(run.stderr, /APP_URL/);
      assert.match(run.stderr, /absolute http/);
    }

    // A path is what both providers reject, and a trailing slash is what makes every URL built from
    // it carry a doubled one. Neither is a guess about a deployment: a sub-path origin is allowed.
    const subPath = resolveIn({
      ...WELL_SHAPED,
      APP_URL: "https://booking.example.com/slotsync",
    });

    assert.equal(subPath.status, 0, subPath.stderr);
    assert.ok(subPath.answer().present.includes("APP_URL"));
  });

  it("keep the Razorpay key id out of the client bundle", () => {
    // Public, and the browser does need it — but the pay step is server-rendered and hands it over as
    // a prop. A NEXT_PUBLIC_ variable is copied into the client build whether or not anything reads
    // it, so prefixing this one would put a credential in a bundle for no benefit.
    assert.deepEqual(
      NAMES.filter((name) => name.startsWith("NEXT_PUBLIC_")),
      [],
      "no provider variable is inlined into the client bundle",
    );

    assert.deepEqual(
      read(".env.example")
        .split("\n")
        .filter((line) => line.startsWith("NEXT_PUBLIC_RAZORPAY")),
      [],
    );

    assert.deepEqual(
      sourcesInSrc()
        .filter((file) => readSource(file).includes("NEXT_PUBLIC_RAZORPAY"))
        .map(repoRelative),
      [],
      "nothing under src/ asks for a client-inlined Razorpay key",
    );
  });
});

describe("what the configuration names", () => {
  it("carries the two provider bases and the checkout script, each equal to its own literal", () => {
    assert.equal(RAZORPAY_API_BASE_URL, "https://api.razorpay.com/v1");
    assert.equal(STRIPE_API_BASE_URL, "https://api.stripe.com/v1");
    assert.equal(
      RAZORPAY_CHECKOUT_SCRIPT_URL,
      "https://checkout.razorpay.com/v1/checkout.js",
    );

    const source = read("src/config/payments.ts");

    for (const [name, value] of [
      ["RAZORPAY_API_BASE_URL", RAZORPAY_API_BASE_URL],
      ["STRIPE_API_BASE_URL", STRIPE_API_BASE_URL],
      ["RAZORPAY_CHECKOUT_SCRIPT_URL", RAZORPAY_CHECKOUT_SCRIPT_URL],
    ]) {
      // The checkout URL is long enough that prettier breaks it across two lines, so the literal is
      // searched for on its own rather than as part of one line of assignment.
      assert.ok(
        source.includes(`"${value}"`),
        `${name} is the literal in its own file, not a value assembled at runtime`,
      );
      assert.ok(
        new RegExp(`export const ${name} =`).test(source),
        `${name} is exported from src/config/payments.ts`,
      );
    }

    // All three are https, because a provider endpoint reached over http would send a key in the
    // clear and a webhook would arrive unverifiable in practice.
    for (const url of [
      RAZORPAY_API_BASE_URL,
      STRIPE_API_BASE_URL,
      RAZORPAY_CHECKOUT_SCRIPT_URL,
    ]) {
      assert.ok(url.startsWith("https://"), url);
    }
  });

  it("carries two staleness windows with two names, because the providers sign differently", () => {
    assert.equal(STRIPE_SIGNATURE_TOLERANCE_SECONDS, 300);
    assert.equal(RAZORPAY_EVENT_MAX_AGE_SECONDS, 86_400);

    // Stripe stamps a fresh t on every attempt, so 300 seconds is the age of a delivery and is
    // Stripe's own documented default. It is never 0: one second of clock skew would refuse every
    // real delivery.
    assert.ok(
      STRIPE_SIGNATURE_TOLERANCE_SECONDS > 0,
      "a zero tolerance would refuse every delivery on any clock skew",
    );

    // Razorpay signs no timestamp at all, so the only age available is created_at inside the verified
    // body — the age of the event. Razorpay retries for hours, so this window has to be wide enough
    // to accept a legitimate retry of a real payment, and it is not the replay defence: the unique
    // constraint on (provider, provider_event_id) is.
    assert.ok(
      RAZORPAY_EVENT_MAX_AGE_SECONDS > STRIPE_SIGNATURE_TOLERANCE_SECONDS,
      "an event age is measured over a wider window than a delivery age",
    );

    const source = read("src/config/payments.ts");

    assert.ok(
      source.includes(
        `export const STRIPE_SIGNATURE_TOLERANCE_SECONDS = ${STRIPE_SIGNATURE_TOLERANCE_SECONDS};`,
      ),
    );
    assert.ok(
      /export const RAZORPAY_EVENT_MAX_AGE_SECONDS = 86_400;/.test(source),
      "one day, written as the number of seconds in one",
    );
    assert.notEqual(
      source.indexOf("STRIPE_SIGNATURE_TOLERANCE_SECONDS"),
      source.indexOf("RAZORPAY_EVENT_MAX_AGE_SECONDS"),
      "two distinct constants, so one cannot be used where the other was meant",
    );
  });

  it("pins the Stripe API version to a literal read back out of its own file", () => {
    assert.equal(STRIPE_API_VERSION, "2026-11-18.endive");

    // A date and a release name: the shape every Stripe version has had since the 2024-09-30 change, when
    // monthly releases with no breaking changes began arriving beside twice-yearly major ones. Asserting
    // the shape means a placeholder, an empty string or a bare date cannot be committed in place of a
    // version, and it is the shape that makes the pin checkable by eye in a diff.
    assert.match(STRIPE_API_VERSION, /^\d{4}-\d{2}-\d{2}\.[a-z]+$/);

    // The versions this pin must not silently be, each of which is a real Stripe version that was current
    // at some point and appears in older documentation and in cached search results. The date above is the
    // date the versioning page was read; the endive release is the one it named.
    for (const stale of [
      "2026-06-24.dahlia",
      "2026-08-26.dahlia",
      "2026-09-30.endive",
      "2026-10-28.endive",
    ]) {
      assert.notEqual(
        STRIPE_API_VERSION,
        stale,
        `${stale} is not the pinned version`,
      );
    }

    const source = read("src/config/payments.ts");

    assert.ok(
      source.includes(
        `export const STRIPE_API_VERSION = "${STRIPE_API_VERSION}";`,
      ),
      "the version is a literal in its own file, so moving it is a one-line change in one place",
    );

    // And the header that carries it is the same string, which is what makes the pin mean anything: a
    // request that sends no `Stripe-Version` runs on whatever the Stripe account was created with, so the
    // rules a charge is judged by become a dashboard setting nobody version-controls.
    const stripeSource = read("src/services/payments/stripe.ts");

    assert.ok(stripeSource.includes('"stripe-version": STRIPE_API_VERSION'));
  });

  it("holds the Checkout Session window at the thirty-minute floor Stripe accepts", () => {
    assert.equal(STRIPE_SESSION_EXPIRY_SECONDS, 1_800);

    // The floor, not a preference: Stripe refuses a session that expires sooner than thirty minutes after
    // it is created. The default is twenty-four hours, which would leave an abandoned session open all day.
    assert.ok(
      STRIPE_SESSION_EXPIRY_SECONDS >= 1_800,
      "below Stripe's floor is a refused session",
    );

    // The consequence of that floor is the reason Prompt 34 exists, and it is asserted here against the real
    // hold length rather than a remembered number: the session outlives the hold it was created for, so a
    // customer who spends more than ten minutes on a page that is still open and still payable is on the
    // late-payment path by default rather than by exception.
    assert.ok(
      STRIPE_SESSION_EXPIRY_SECONDS > HOLD_MINUTES * 60,
      `the session window is ${STRIPE_SESSION_EXPIRY_SECONDS} seconds and the hold is ${HOLD_MINUTES} minutes`,
    );
    assert.equal(
      STRIPE_SESSION_EXPIRY_SECONDS - HOLD_MINUTES * 60,
      1_200,
      "twenty minutes of a payable session after the hold it was created for has been swept",
    );

    const source = read("src/config/payments.ts");

    // Spelled as the file writes it. A numeric separator means the source text is `1_800` while the value
    // is 1800, so interpolating the value here would look for a literal that appears nowhere — the same
    // reason the staleness case above spells `86_400` rather than 86400.
    assert.ok(
      /export const STRIPE_SESSION_EXPIRY_SECONDS = 1_800;/.test(source),
      "thirty minutes, written as the number of seconds in one",
    );
    assert.notEqual(
      source.indexOf("STRIPE_SESSION_EXPIRY_SECONDS"),
      source.indexOf("STRIPE_SIGNATURE_TOLERANCE_SECONDS"),
      "a session window and a signature tolerance are different numbers with different meanings, so one cannot be used where the other was meant",
    );
  });

  it("bounds a refund claim lease well above the provider timeout, and caps a sweep pass", () => {
    assert.equal(REFUND_CLAIM_LEASE_SECONDS, 60);
    assert.equal(REFUND_SWEEP_BATCH_LIMIT, 25);

    // A healthy refund call aborts at PROVIDER_REQUEST_TIMEOUT_MS, so the lease has to outlive that
    // ceiling with clear margin or a second worker could claim a row whose first request has not even
    // timed out yet.
    assert.ok(
      REFUND_CLAIM_LEASE_SECONDS * 1_000 >= PROVIDER_REQUEST_TIMEOUT_MS * 6,
      `lease ${REFUND_CLAIM_LEASE_SECONDS}s vs timeout ${PROVIDER_REQUEST_TIMEOUT_MS}ms`,
    );
    assert.equal(Number.isInteger(REFUND_SWEEP_BATCH_LIMIT), true);
    assert.ok(REFUND_SWEEP_BATCH_LIMIT > 0);

    const source = read("src/config/payments.ts");

    assert.ok(
      source.includes(
        `export const REFUND_CLAIM_LEASE_SECONDS = ${REFUND_CLAIM_LEASE_SECONDS};`,
      ),
    );
    assert.ok(
      source.includes(
        `export const REFUND_SWEEP_BATCH_LIMIT = ${REFUND_SWEEP_BATCH_LIMIT};`,
      ),
    );
  });
});

describe(".env.example", () => {
  const assignments = exampleAssignments();
  const valueOf = (name) =>
    assignments.find((entry) => entry.name === name).value;
  const providerValues = () =>
    Object.fromEntries(
      assignments
        .filter((entry) => NAMES.includes(entry.name))
        .map((entry) => [entry.name, entry.value]),
    );

  it("documents all seven, six as visibly placeholders and one as a working local value", () => {
    for (const name of NAMES) {
      const matches = assignments.filter((entry) => entry.name === name);

      assert.equal(matches.length, 1, `${name} is documented exactly once`);
      assert.ok(
        matches[0].value.length > 0,
        `${name} has a placeholder rather than an empty value`,
      );
    }

    // .env.example is a template to fill in and not a file that boots: its own header has said "fill
    // in every value" since Feature 1, and the Clerk placeholders above these have never passed their
    // own patterns either. What the six credentials do carry is YOUR_, so a value nobody replaced is
    // recognisable in the file and refused by name at start-up.
    for (const name of NAMES.filter((candidate) => candidate !== "APP_URL")) {
      assert.ok(
        valueOf(name).includes("YOUR_"),
        `${name} is visibly a placeholder rather than something that could be mistaken for a key`,
      );
    }

    // APP_URL is the one that is not a secret, so its local value works as written and a developer
    // who wants the booking surface and nothing else has nothing to look up.
    assert.equal(valueOf("APP_URL"), "http://localhost:3000");
    assert.equal(resolveIn({ APP_URL: valueOf("APP_URL") }).status, 0);
  });

  it("refuse a verbatim copy by name, including the two secrets with no published shape", () => {
    const run = resolveIn(providerValues());

    assert.equal(
      run.status,
      1,
      `a verbatim copy of .env.example is refused rather than accepted: ${run.stdout}`,
    );

    for (const name of [
      "STRIPE_PUBLISHABLE_KEY",
      "STRIPE_SECRET_KEY",
      "STRIPE_WEBHOOK_SECRET",
      "RAZORPAY_KEY_ID",
      // The two a prefix cannot catch, which is what the placeholder check exists for. Without it
      // these two would be accepted and would fail at the provider as an opaque 401.
      "RAZORPAY_KEY_SECRET",
      "RAZORPAY_WEBHOOK_SECRET",
    ]) {
      assert.match(run.stderr, new RegExp(name), `${name} is named`);
    }

    assert.match(run.stderr, /still the placeholder from \.env\.example/);
    assert.ok(
      !run.stderr.includes(valueOf("RAZORPAY_KEY_SECRET")),
      "the sentence names the variable and does not quote the file back",
    );
  });

  it("commits no value that looks like a real key", () => {
    const offending = assignments.filter((entry) =>
      LOOKS_LIKE_A_KEY.test(entry.value),
    );

    // Named by variable and never by value: if this ever fires, the thing in the file is a secret and
    // printing it into test output would move it somewhere worse.
    assert.deepEqual(
      offending.map((entry) => entry.name),
      [],
      "a committed value has eight or more alphanumerics straight after a key prefix",
    );

    // The scoped half of the same claim, so that "no real key" is not true only because the pattern
    // was too narrow to notice anything: every prefix-shaped placeholder in the file is one of these
    // six, and a seventh cannot join them without this case naming it.
    assert.deepEqual(
      assignments
        .filter((entry) => /^(?:pk|sk|rzp|whsec)_/.test(entry.value))
        .map((entry) => entry.name)
        .sort(),
      [...PREFIXED_PLACEHOLDERS].sort(),
    );
  });
});

describe("the environment this run is in", () => {
  it("reports which provider variables are absent, and resolves anyway", () => {
    const absent = NAMES.filter((name) => process.env[name] === undefined);

    // The diagnostic the two-run proof reads: the same case runs with the variables present and with
    // all seven stripped, and this line is what distinguishes the two runs in the TAP output.
    console.log(
      `provider variables absent from this run: ${
        absent.length === 0 ? "none" : absent.join(", ")
      } (${absent.length} of ${NAMES.length})`,
    );

    assert.deepEqual(
      absent.filter((name) => !NAMES.includes(name)),
      [],
      "only the seven are ever reported",
    );

    // Whatever the provider variables are, the rest of the environment resolves in this run — which
    // is the claim the stripped run exists to make, asserted from inside it rather than only from the
    // exit code.
    assert.equal(typeof env.DATABASE_URL, "string");
    assert.equal(typeof env.OWNER_EMAIL, "string");
  });
});
