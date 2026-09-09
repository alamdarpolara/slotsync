"use strict";

// The public pay action, against a real database and a scripted network: what a posted form is turned
// into, and where the customer is sent for every answer the order can give.
//
// Three things make this suite different from the hold action's. The action reaches for cookies, so every
// call runs inside a request scope built the way Next builds one for a Server Action rather than being
// called bare — bare, `cookies()` throws and a case would be proving what happens outside a request. The
// action calls a provider it is given no way to inject, so the seam is the platform's own `fetch`, and
// the answers come from the same scripts the provider suites use. And one refusal — a deployment with no
// credentials at all — cannot exist in a process whose support modules assign fake ones, so it is spawned
// as a process of its own.
//
// No case reaches a provider. The one that could is the child process, which counts its calls and fails
// if the count is not zero.

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { after, before, beforeEach, describe, it } = require("node:test");
const { eq } = require("drizzle-orm");

// Registers the `@/` alias and the TypeScript loader. Explicit rather than inherited, so the order of
// the requires below can change for a reason of its own without breaking this one.
require("./support/load-typescript.cjs").install();

// First of the two ordering constraints in this file, and load-bearing rather than tidy: this module
// installs the AsyncLocalStorage global that Next's server modules read when they are *loaded*, so a
// require that pulled one of them in earlier would leave a stub behind and every scope below would throw
// an invariant instead of running an action.
const {
  cookieOf,
  inActionScope,
  replayOf,
} = require("./support/request-scope.cjs");

// Second: each provider script assigns its own obviously-fake credentials to `process.env` at require
// time, and `env` resolves the whole schema on first access and memoises it. The harness reaches the
// database and therefore `env`, so requiring it first would freeze whatever this machine happened to
// have and make the cases below about one operator's `.env`.
const { createRazorpayScript } = require("./support/razorpay-provider.cjs");
const { createStripeScript } = require("./support/stripe-provider.cjs");

const {
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");
const { ROOT, readSource, stripComments } = require("./support/sources.cjs");

const { pay } = require("@/app/book/actions/pay");
const { PROVIDER_ENV_KEYS } = require("@/config/env");
const { bookHref, holdHref, holdPath, PAY_NOTICES } = require("@/lib/links");
const {
  paySubmissionCookieName,
  readPaySubmission,
} = require("@/lib/pay-submission");

const ACTION_SOURCE = join(ROOT, "src", "app", "book", "actions", "pay.ts");

const KOLKATA = "Asia/Kolkata";
const DATE = "2027-06-20";
const STARTS_AT = new Date("2027-06-20T05:00:00.000Z");
const ENDS_AT = new Date("2027-06-20T06:00:00.000Z");

// Distinctive on purpose. A case that asserts a value appears nowhere has to be able to recognise it,
// and "Customer One" is a fixture in three other suites.
const TYPED = {
  customerName: "Zephyrine Quorum",
  customerEmail: "Zephyrine.Quorum@Example.COM",
  customerPhone: "9876500011",
};

// What the same three values look like once parsed: an address folded to one case and a bare national
// number read in the business's own region.
const STORED = {
  customerName: "Zephyrine Quorum",
  customerEmail: "zephyrine.quorum@example.com",
  customerPhone: "+919876500011",
};

const observed = {};

// A hold as the hold path writes one: pending, live against the real clock the action reads, and with no
// customer yet, because the slot form carries nothing about a person.
async function addHold(serviceId, overrides = {}) {
  const [row] = await db
    .insert(schema.bookings)
    .values({
      serviceId,
      startsAt: STARTS_AT,
      endsAt: ENDS_AT,
      status: "pending",
      holdExpiresAt: new Date(Date.now() + 600_000),
      customerName: null,
      customerEmail: null,
      customerPhone: null,
      ...overrides,
    })
    .returning();

  return row;
}

// A form as the pay step renders one: the hold, the two fields the page fills in from the row, and the
// three a customer types.
function formFor(hold, over = {}) {
  const form = new FormData();

  form.set("holdId", over.holdId ?? hold.id);
  form.set("serviceId", over.serviceId ?? hold.serviceId);
  form.set("date", over.date ?? DATE);
  form.set("customerName", over.customerName ?? TYPED.customerName);
  form.set("customerEmail", over.customerEmail ?? TYPED.customerEmail);
  form.set("customerPhone", over.customerPhone ?? TYPED.customerPhone);

  return form;
}

const paymentsOf = async (bookingId) =>
  db
    .select()
    .from(schema.payments)
    .where(eq(schema.payments.bookingId, bookingId));

const bookingOf = async (bookingId) => {
  const [row] = await db
    .select()
    .from(schema.bookings)
    .where(eq(schema.bookings.id, bookingId));

  return row;
};

async function reset() {
  await db.delete(schema.payments);
  await db.delete(schema.bookings);
}

// Every provider call this suite answers, at the boundary `transport.ts` actually uses: the global
// `fetch`. The action takes no transport and cannot be given one — a form posts one argument, and an
// action that accepted options would be accepting them from a client — so the seam is the platform's,
// exactly as it is in production. The bodies come from the same scripts the provider suites use, so what
// a provider answers with has one source rather than two.
async function scripted(provider, run) {
  const script =
    provider === "stripe" ? createStripeScript() : createRazorpayScript();
  const calls = [];
  const original = globalThis.fetch;

  globalThis.fetch = async (url, init = {}) => {
    const request = {
      url: String(url),
      method: init.method ?? "GET",
      headers: init.headers ?? {},
      body: typeof init.body === "string" ? init.body : "",
    };

    calls.push(request);

    // Throws for the two shapes that throw — a timeout and a provider that cannot be reached — which is
    // what a real fetch does and what `transport.ts` maps.
    const answer = await script.transport(request);

    return new Response(answer.body, { status: answer.status });
  };

  try {
    return await run({ script, calls });
  } finally {
    globalThis.fetch = original;
  }
}

// Where the customer is sent, what the response would set, and what the action reported.
//
// The action returns nothing on any path, so a return is a failure rather than a case that passed
// quietly: what arrives instead is Next's own control-flow error, whose digest carries the location.
async function posted(form, options = {}) {
  const warnings = [];
  const reported = console.warn;

  console.warn = (...parts) => warnings.push(parts.join(" "));

  try {
    const { result, sent } = await inActionScope(
      {
        path: options.path ?? "/book",
        cookieHeader: options.cookieHeader,
      },
      async () => {
        const error = await pay(form).then(
          () => null,
          (thrown) => thrown,
        );

        assert.ok(error !== null, "the action returned instead of redirecting");

        const digest = String(error.digest);

        assert.match(digest, /^NEXT_REDIRECT;/, digest);

        return digest.split(";")[2];
      },
    );

    return { location: result, sent: sent.map(cookieOf), warnings };
  } finally {
    console.warn = reported;
  }
}

// The refusal a response carries, or undefined when it carries only the deletion every response makes.
function refusalOf(sent, holdId) {
  const name = paySubmissionCookieName(holdId);

  return sent.find((cookie) => cookie.name === name && cookie.value !== "");
}

// The deletion a response carries. Every path clears before it decides, so every response has one.
function deletionOf(sent, holdId) {
  const name = paySubmissionCookieName(holdId);

  return sent.find((cookie) => cookie.name === name && cookie.value === "");
}

// Reads a refusal back the way the page will: a second request, arriving with the cookie the first one
// set, on the path it was scoped to.
async function readBack(sent, holdId) {
  const refusal = refusalOf(sent, holdId);

  assert.ok(refusal !== undefined, "the response carried no refusal");

  const { result } = await inActionScope(
    { path: holdPath(holdId), cookieHeader: replayOf(refusal.raw) },
    async () => {
      const { cookies } = require("next/headers");

      return readPaySubmission(await cookies(), holdId);
    },
  );

  return result;
}

// How many times one thing appears, for the cases that claim a module does something in exactly one
// place: a second copy of a decision is a second way for two paths to disagree about it.
const countOf = (source, needle) => source.split(needle).length - 1;

// The body of one function, found by brace matching over the source with its comments taken out, so a
// claim about a function is not a claim about a file. Comments are removed first because this
// repository's comments contain braces; template placeholders are balanced, so the count survives them.
function functionBody(source, marker) {
  const code = stripComments(source);
  const start = code.indexOf(marker);

  assert.ok(start >= 0, `${marker} is not in the source`);

  const opens = code.indexOf("{", start);
  let depth = 0;

  for (let index = opens; index < code.length; index += 1) {
    if (code[index] === "{") {
      depth += 1;
    } else if (code[index] === "}") {
      depth -= 1;

      if (depth === 0) {
        return code.slice(opens, index + 1);
      }
    }
  }

  assert.fail(`${marker} never closes`);
}

// The union's literals, read out of the source that declares them, because `src/lib` sits below
// `src/services` and may not import the type it mirrors.
function literalsOf(source, from, to) {
  const start = source.indexOf(from);

  assert.ok(start >= 0, `${from} is not in the source`);

  const end = source.indexOf(to, start);

  assert.ok(end > start, `${to} does not follow ${from}`);

  return [...source.slice(start, end).matchAll(/"([a-z_]+)"/g)].map(
    (match) => match[1],
  );
}

before(async () => {
  await emptyEveryTable();
  await seedBusiness(KOLKATA);

  // Rupees, so the routing picks Razorpay: a checkout that opens over the pay step and hands back no
  // address to redirect to.
  observed.haircut = await addService({
    name: "Haircut",
    durationMinutes: 60,
    price: 120000,
    currency: "INR",
  });
  // Dollars, so the routing picks Stripe: a provider that serves its own page and hands back its address.
  observed.consult = await addService({
    name: "Consultation",
    durationMinutes: 30,
    price: 4500,
    currency: "USD",
  });
  // `services_price_non_negative` allows this and `payments_amount_positive` refuses it, so a free
  // service can be held and cannot be paid for.
  observed.intro = await addService({
    name: "Introduction",
    durationMinutes: 15,
    price: 0,
    currency: "INR",
  });
});

after(async () => {
  await emptyEveryTable();
  await close();
});

describe("a form that pays for a hold", () => {
  beforeEach(reset);

  it("sends the customer back to the hold when the provider's checkout opens over it", async () => {
    const hold = await addHold(observed.haircut.id);

    await scripted("razorpay", async ({ calls }) => {
      const { location, sent, warnings } = await posted(formFor(hold), {
        path: holdPath(hold.id),
      });

      // Razorpay serves no page of its own to redirect to, so the customer goes back to the hold and the
      // pay control renders from the row the order was written into.
      assert.equal(location, holdHref(hold.id));
      assert.deepEqual(warnings, []);
      assert.equal(refusalOf(sent, hold.id), undefined);

      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, "https://api.razorpay.com/v1/orders");

      const [payment] = await paymentsOf(hold.id);

      assert.equal(payment.provider, "razorpay");
      assert.equal(payment.status, "created");
      assert.equal(payment.amount, 120000);
      assert.equal(payment.currency, "INR");
      assert.match(payment.providerOrderId, /^order_/);
    });

    // Paying is not confirming: the row a webhook will confirm is still the hold it was.
    const booking = await bookingOf(hold.id);

    assert.equal(booking.status, "pending");
    assert.equal(booking.customerName, STORED.customerName);
    assert.equal(booking.customerEmail, STORED.customerEmail);
    assert.equal(booking.customerPhone, STORED.customerPhone);
  });

  it("sends the customer to the provider's own page when the provider serves one", async () => {
    const hold = await addHold(observed.consult.id);

    await scripted("stripe", async ({ calls }) => {
      const { location, warnings } = await posted(formFor(hold), {
        path: holdPath(hold.id),
      });

      assert.deepEqual(warnings, []);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, "https://api.stripe.com/v1/checkout/sessions");

      const [payment] = await paymentsOf(hold.id);

      assert.equal(payment.provider, "stripe");
      assert.equal(payment.status, "created");
      assert.equal(payment.currency, "USD");
      // The address the customer is sent to names the order the row recorded, and the row holds the
      // identifier rather than the address: a session URL is used once, in the response that created it,
      // because a page that redirected to a remembered one would break the moment an email prefetcher
      // got there first.
      assert.equal(
        location,
        `https://checkout.stripe.com/c/pay/${payment.providerOrderId}`,
      );
      assert.ok(
        !Object.keys(payment).some((column) => /url/i.test(column)),
        "the row stores an address",
      );
      assert.ok(
        !Object.values(payment).some(
          (value) =>
            typeof value === "string" && value.includes("checkout.stripe.com"),
        ),
        "a column holds the session address",
      );
    });
  });

  it("answers a second post of the same form with the order the first made, and asks the provider once", async () => {
    const hold = await addHold(observed.haircut.id);

    await scripted("razorpay", async ({ calls }) => {
      const first = await posted(formFor(hold), { path: holdPath(hold.id) });
      const second = await posted(formFor(hold), { path: holdPath(hold.id) });

      assert.equal(first.location, holdHref(hold.id));
      assert.equal(second.location, holdHref(hold.id));
      assert.deepEqual(second.warnings, []);

      // A second click is the common case and two tabs the rare one, and neither may mint a second order:
      // the loser is answered with the winner's row and the provider is not asked again.
      assert.equal(calls.length, 1);
      assert.equal((await paymentsOf(hold.id)).length, 1);
    });
  });

  it("hands the provider the booking and nothing about the customer", async () => {
    const rupee = await addHold(observed.haircut.id);

    await scripted("razorpay", async ({ calls }) => {
      await posted(formFor(rupee), { path: holdPath(rupee.id) });

      const [call] = calls;
      const body = JSON.parse(call.body);

      assert.deepEqual(Object.keys(body).sort(), [
        "amount",
        "currency",
        "notes",
        "payment_capture",
        "receipt",
      ]);
      assert.equal(body.receipt, rupee.id);
      assert.deepEqual(body.notes, { booking_id: rupee.id });
      assert.equal(body.payment_capture, true);

      for (const value of Object.values(TYPED)) {
        assert.ok(!call.body.includes(value), `the request carries ${value}`);
      }

      for (const value of Object.values(STORED)) {
        assert.ok(!call.body.includes(value), `the request carries ${value}`);
      }
    });

    await reset();

    const dollar = await addHold(observed.consult.id);

    await scripted("stripe", async ({ calls }) => {
      await posted(formFor(dollar), { path: holdPath(dollar.id) });

      const [call] = calls;

      for (const value of [...Object.values(TYPED), ...Object.values(STORED)]) {
        assert.ok(!call.body.includes(value), `the request carries ${value}`);
      }

      // The one name on the wire is the service's, which is what the customer sees on the provider's own
      // page. Stripe collects the customer's details itself and this application sends none.
      assert.ok(call.body.includes("Consultation"));
    });
  });
});

describe("a refusal for every reason the service can give", () => {
  beforeEach(reset);

  it("answers the three refusals about the hold with the hold page and no word in the link", async () => {
    const cases = [
      // An identifier that is one, and names nothing.
      ["hold_not_found", async () => ({ hold: { id: randomUUID() } })],
      // A hold whose ten minutes ran out, which the sweep turns into an expired booking first.
      [
        "hold_ended",
        async () => ({
          hold: await addHold(observed.haircut.id, {
            holdExpiresAt: new Date(Date.now() - 60_000),
          }),
        }),
      ],
      // A service that can be held and cannot be charged for.
      [
        "price_unavailable",
        async () => ({ hold: await addHold(observed.intro.id) }),
      ],
    ];

    await scripted("razorpay", async ({ calls }) => {
      for (const [reason, fixture] of cases) {
        await reset();

        const { hold } = await fixture();
        const { location, sent, warnings } = await posted(
          formFor(hold, { serviceId: hold.serviceId ?? observed.intro.id }),
          { path: holdPath(hold.id) },
        );

        // The page reads the hold, so each of these three is already a state it renders from the row. A
        // word in the link would be a second source for one fact, and the reloaded page would trust the
        // one that cannot notice the hold coming back.
        assert.equal(location, holdHref(hold.id), reason);
        assert.equal(new URL(location, "http://x").search, "", reason);
        assert.equal(refusalOf(sent, hold.id), undefined, reason);

        assert.equal(warnings.length, 1, reason);
        assert.match(warnings[0], new RegExp(`was refused: ${reason}`), reason);

        assert.equal((await paymentsOf(hold.id)).length, 0, reason);
      }

      // Not one of the three reached a provider.
      assert.equal(calls.length, 0);
    });

    // And the expired one was swept rather than merely refused: the row says expired, so the page and the
    // action agree about why.
    await reset();

    const lapsed = await addHold(observed.haircut.id, {
      holdExpiresAt: new Date(Date.now() - 60_000),
    });

    await posted(formFor(lapsed), { path: holdPath(lapsed.id) });

    assert.equal((await bookingOf(lapsed.id)).status, "expired");
  });

  it("answers every way a provider can fail with the notice that names it", async () => {
    const cases = [
      ["razorpay", "timeout", "timeout"],
      ["razorpay", "refused", "refused"],
      ["razorpay", "unavailable", "unavailable"],
      ["razorpay", "malformed", "malformed"],
      // A provider that cannot be reached at all is told apart from one that gave up being waited for,
      // and the customer is told the same thing about both: the payment did not happen.
      ["razorpay", "unreachable", "unavailable"],
      // Razorpay's duplicate is a receipt it has already seen; Stripe's is an idempotency key reused with
      // different parameters. Two vocabularies, one notice, and the reason the notice exists.
      ["razorpay", "duplicate", "duplicate"],
      ["stripe", "duplicate", "duplicate"],
    ];

    for (const [provider, shape, notice] of cases) {
      await reset();

      const service =
        provider === "stripe" ? observed.consult : observed.haircut;
      const hold = await addHold(service.id);

      await scripted(provider, async ({ script, calls }) => {
        const reason = script.script(shape);

        assert.equal(reason, notice, shape);

        const { location, sent, warnings } = await posted(formFor(hold), {
          path: holdPath(hold.id),
        });

        assert.equal(location, holdHref(hold.id, { pay: notice }), shape);
        assert.equal(refusalOf(sent, hold.id), undefined, shape);
        assert.equal(calls.length, 1, shape);

        assert.equal(warnings.length, 1, shape);
        assert.match(warnings[0], new RegExp(`was refused: ${notice}`), shape);

        // The claim is marked failed, which frees the retry through the partial index, and the hold is
        // left exactly as it was: a provider that is down is not a reason to take a customer's time.
        const [payment] = await paymentsOf(hold.id);

        assert.equal(payment.status, "failed", shape);
        assert.equal(payment.providerOrderId, null, shape);

        const booking = await bookingOf(hold.id);

        assert.equal(booking.status, "pending", shape);
        assert.ok(booking.holdExpiresAt > new Date(), shape);
        // The details stay stored: they were written before the call, they are not what failed, and
        // asking for them again would be asking for something the customer already gave.
        assert.equal(booking.customerName, STORED.customerName, shape);
      });
    }
  });

  it("leaves the retry one click away after a provider could not be reached", async () => {
    const hold = await addHold(observed.haircut.id);

    await scripted("razorpay", async ({ script, calls }) => {
      script.script("timeout");

      const refused = await posted(formFor(hold), { path: holdPath(hold.id) });

      assert.equal(refused.location, holdHref(hold.id, { pay: "timeout" }));

      // The same form, posted again, with nothing corrected: the hold is still live and the failed claim
      // is not in the way, because a partial unique index does not count a failed row.
      const retried = await posted(formFor(hold), { path: holdPath(hold.id) });

      assert.equal(retried.location, holdHref(hold.id));
      assert.equal(calls.length, 2);

      const payments = await paymentsOf(hold.id);

      assert.equal(payments.length, 2);
      assert.deepEqual(payments.map((payment) => payment.status).sort(), [
        "created",
        "failed",
      ]);
    });
  });

  it("answers a deployment with no provider credentials with a sentence and no call", async () => {
    // `env` memoises, and the support modules above assign fake credentials before anything reads it, so
    // a missing variable cannot be arranged inside this process. It is arranged in one of its own,
    // spawned with every provider variable deleted — which is also the honest shape of the case, since a
    // deployment with no credentials is a process with no credentials.
    const directory = mkdtempSync(join(tmpdir(), "slotsync-pay-"));
    const outFile = join(directory, "refusal.json");
    const childEnv = { ...process.env };

    delete childEnv.NODE_OPTIONS;

    for (const key of PROVIDER_ENV_KEYS) {
      delete childEnv[key];
    }

    // Both providers, so the case is about credentials and not about one of them.
    assert.ok(PROVIDER_ENV_KEYS.includes("RAZORPAY_KEY_ID"));
    assert.ok(PROVIDER_ENV_KEYS.includes("STRIPE_SECRET_KEY"));

    try {
      const run = spawnSync(
        process.execPath,
        [join(ROOT, "tests", "support", "pay-not-configured.cjs"), outFile],
        { cwd: ROOT, env: childEnv, encoding: "utf8" },
      );

      const answer = JSON.parse(readFileSync(outFile, "utf8"));

      assert.equal(run.status, 0, run.stderr);
      assert.equal(answer.failed, undefined, answer.failed);
      assert.equal(answer.returned, false);
      assert.equal(
        answer.calls,
        0,
        "a provider was called with no credentials",
      );
      assert.equal(
        answer.location,
        holdHref(answer.holdId, { pay: "not_configured" }),
      );
      assert.equal(answer.payments, 0);
      assert.equal(answer.bookingStatus, "pending");
      assert.equal(answer.customerName, null);

      assert.equal(answer.warnings.length, 1);
      assert.match(answer.warnings[0], /was refused: not_configured/);
      // One sentence, naming the variable and never a value.
      assert.equal(answer.warnings[0].split("\n").length, 1);
      assert.match(answer.warnings[0], /RAZORPAY_KEY_ID/);
      assert.ok(!/rzp_|sk_|whsec_/.test(answer.warnings[0]));
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("uses every notice it has, and none it does not", async () => {
    assert.equal(PAY_NOTICES.length, 6);

    // The six are the provider's six order-failure reasons verbatim, read out of the source that declares
    // them, because `src/lib` sits below `src/services` and may not import the union it mirrors.
    const providerSource = stripComments(
      readSource(join(ROOT, "src", "services", "payments", "provider.ts")),
    );

    assert.deepEqual(
      literalsOf(
        providerSource,
        "export type OrderFailureReason",
        "export type OrderFailure =",
      ).sort(),
      [...PAY_NOTICES].sort(),
    );

    // And the mapping this action makes is total over the nine reasons the service can answer with: three
    // about the hold, which the hold page renders from the row, and six about the payment, which no row
    // can show.
    const ordersSource = stripComments(
      readSource(join(ROOT, "src", "services", "payments", "orders.ts")),
    );
    const refusal = ordersSource.slice(
      ordersSource.indexOf("export type OrderRefusal"),
      ordersSource.indexOf("export type PlacedOrder"),
    );
    const aboutTheHold = literalsOf(
      ordersSource,
      "export type OrderRefusal",
      "export type PlacedOrder",
    );

    assert.deepEqual(aboutTheHold.sort(), [
      "hold_ended",
      "hold_not_found",
      "price_unavailable",
    ]);
    assert.ok(
      refusal.includes("OrderFailureReason"),
      "the six payment refusals are not part of the union",
    );
    assert.equal(aboutTheHold.length + PAY_NOTICES.length, 9);

    // The action names exactly those three, so a tenth reason would have to be added here too — and
    // TypeScript would say so first, since `noticeFor` answers a literal union.
    const action = stripComments(readSource(ACTION_SOURCE));
    const noticeFor = action.slice(action.indexOf("function noticeFor"));

    for (const reason of aboutTheHold) {
      assert.ok(
        noticeFor.includes(`"${reason}"`),
        `noticeFor does not name ${reason}`,
      );
    }
  });
});

describe("a form this page could not have sent", () => {
  beforeEach(reset);

  it("answers an identifier that is not one by sending the customer to the picker", async () => {
    const hold = await addHold(observed.haircut.id);
    const forms = [
      formFor(hold, { holdId: "" }),
      formFor(hold, { holdId: "haircut" }),
      formFor(hold, { holdId: hold.id.slice(0, -1) }),
      formFor(hold, { holdId: `${hold.id}0` }),
      (() => {
        const form = formFor(hold);

        form.delete("holdId");

        return form;
      })(),
    ];

    await scripted("razorpay", async ({ calls }) => {
      for (const form of forms) {
        const { location, sent, warnings } = await posted(form);

        assert.equal(location, bookHref({}));
        // With no identifier there is no cookie to clear and no page to go back to, so the response
        // carries nothing at all.
        assert.deepEqual(sent, []);
        assert.equal(warnings.length, 1);
        assert.match(warnings[0], /not one this page could have sent/);
        assert.equal((await paymentsOf(hold.id)).length, 0);
      }

      assert.equal(calls.length, 0);
    });
  });

  it("answers a form whose own hidden fields are wrong by sending the customer to the picker", async () => {
    const hold = await addHold(observed.haircut.id);
    const forms = [
      formFor(hold, { serviceId: "haircut" }),
      formFor(hold, { date: "banana" }),
      (() => {
        const form = formFor(hold);

        form.delete("date");

        return form;
      })(),
    ];

    await scripted("razorpay", async ({ calls }) => {
      for (const form of forms) {
        const { location, sent, warnings } = await posted(form, {
          path: holdPath(hold.id),
        });

        // The page fills these two in itself, so a wrong one is not something a customer can correct on
        // the pay step: resubmitting would send the same thing back. The picker is the honest answer.
        assert.equal(location, bookHref({}));
        assert.equal(warnings.length, 1);
        assert.match(warnings[0], /not one this page could have sent/);
        // The identifier was good, so the refusal this request arrived with was cleared on the way past.
        assert.ok(deletionOf(sent, hold.id) !== undefined);
        assert.equal(refusalOf(sent, hold.id), undefined);
        assert.equal((await paymentsOf(hold.id)).length, 0);
      }

      assert.equal(calls.length, 0);
    });
  });

  it("answers a business that cannot take a payment by sending the customer to the picker", async () => {
    const hold = await addHold(observed.haircut.id);

    await db.delete(schema.businessSettings);

    try {
      const { location, warnings } = await posted(formFor(hold));

      assert.equal(location, bookHref({}));
      assert.equal(warnings.length, 1);
      assert.match(warnings[0], /the business cannot take one/);
      assert.equal((await paymentsOf(hold.id)).length, 0);
    } finally {
      await seedBusiness(KOLKATA);
    }
  });
});

describe("what the customer typed comes back to the field they typed it into", () => {
  beforeEach(reset);

  it("answers a wrong number with the pay step, the number, and the sentence for it", async () => {
    const hold = await addHold(observed.haircut.id);

    const { location, sent, warnings } = await posted(
      formFor(hold, { customerPhone: "call me" }),
      { path: holdPath(hold.id) },
    );

    // The pay step, with no notice: a field-level refusal belongs beside the field, not in a sentence
    // about the page.
    assert.equal(location, holdHref(hold.id));
    assert.equal(new URL(location, "http://x").search, "");

    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /Refused the details/);
    assert.match(warnings[0], /customerPhone/);

    const refusal = refusalOf(sent, hold.id);

    assert.ok(refusal !== undefined, "the response carried no refusal");
    assert.ok(refusal.attributes.includes("HttpOnly"));
    assert.ok(refusal.attributes.includes("SameSite=strict"));
    assert.ok(refusal.attributes.includes(`Path=${holdPath(hold.id)}`));
    assert.ok(refusal.attributes.includes("Max-Age=300"));

    // What comes back out is what went in, including the value that was refused.
    assert.deepEqual(await readBack(sent, hold.id), {
      ...TYPED,
      customerPhone: "call me",
      issues: [
        {
          field: "customerPhone",
          // The schema's own sentence, character for character: a page renders it beside the field, so a
          // paraphrase here would be a paraphrase the customer reads.
          message:
            "Must contain only digits, and the spaces, dashes and parentheses that group them",
        },
      ],
    });

    // And nothing was stored: a refused submission writes no claim and no detail.
    assert.equal((await paymentsOf(hold.id)).length, 0);

    const booking = await bookingOf(hold.id);

    assert.equal(booking.customerName, null);
    assert.equal(booking.customerEmail, null);
    assert.equal(booking.customerPhone, null);
  });

  it("answers three wrong details with three messages, each on its own field", async () => {
    const hold = await addHold(observed.haircut.id);

    const { location, sent, warnings } = await posted(
      formFor(hold, {
        customerName: "9876543210",
        customerEmail: "zephyrine at example dot com",
        customerPhone: "12345",
      }),
      { path: holdPath(hold.id) },
    );

    assert.equal(location, holdHref(hold.id));
    assert.equal(warnings.length, 1);

    const read = await readBack(sent, hold.id);

    assert.equal(read.customerName, "9876543210");
    assert.equal(read.customerEmail, "zephyrine at example dot com");
    assert.equal(read.customerPhone, "12345");
    assert.deepEqual(read.issues.map((issue) => issue.field).sort(), [
      "customerEmail",
      "customerName",
      "customerPhone",
    ]);

    // One sentence per field, each the schema's own: a name that is only digits, an address that is not
    // one, and a number too short to be a national one.
    assert.deepEqual(
      Object.fromEntries(
        read.issues.map((issue) => [issue.field, issue.message]),
      ),
      {
        customerName: "Must be a name, not a string of digits",
        customerEmail: "Must be a real email address",
        customerPhone:
          "Must be the national number for this business's country, or start with + and the country code",
      },
    );
  });

  it("keeps a value out of the link and out of the log", async () => {
    const hold = await addHold(observed.haircut.id);
    const values = [...Object.values(TYPED), "call me"];

    const { location, warnings } = await posted(
      formFor(hold, { customerPhone: "call me" }),
      { path: holdPath(hold.id) },
    );

    for (const value of values) {
      assert.ok(!location.includes(value), `the link carries ${value}`);

      for (const warning of warnings) {
        assert.ok(!warning.includes(value), `the log carries ${value}`);
      }
    }

    // The log describes a refusal by path and code, which is the shape `describeIssues` has, and by
    // nothing else: an address or a number in a log has moved PII out of a table that is never dumped and
    // into a file that is.
    assert.match(warnings[0], /customerPhone [a-z_]+/);
  });

  it("clears the refusal it arrives with, whatever it decides", async () => {
    const hold = await addHold(observed.haircut.id);

    const refused = await posted(formFor(hold, { customerPhone: "call me" }), {
      path: holdPath(hold.id),
    });
    const carried = replayOf(refusalOf(refused.sent, hold.id).raw);

    // A page cannot clear a cookie — they are mutable only inside an action — so the next action is what
    // removes one, and it does so before it knows what it is going to decide.
    await scripted("razorpay", async () => {
      const ordered = await posted(formFor(hold), {
        path: holdPath(hold.id),
        cookieHeader: carried,
      });

      assert.equal(ordered.location, holdHref(hold.id));
      assert.ok(deletionOf(ordered.sent, hold.id) !== undefined);
      assert.equal(refusalOf(ordered.sent, hold.id), undefined);
      assert.equal((await paymentsOf(hold.id)).length, 1);
    });

    await reset();

    // And a cookie this server cannot read is replaced without being reported, because the action never
    // parses one — reading is the page's half, and a page is where a stale cookie gets noticed.
    const fresh = await addHold(observed.haircut.id);
    const junk = await posted(formFor(fresh, { customerPhone: "call me" }), {
      path: holdPath(fresh.id),
      cookieHeader: `${paySubmissionCookieName(fresh.id)}=not-json`,
    });

    assert.deepEqual(
      junk.warnings.filter((line) => /could not be read/.test(line)),
      [],
    );
    assert.equal(junk.location, holdHref(fresh.id));
    assert.ok(refusalOf(junk.sent, fresh.id) !== undefined);
    assert.deepEqual(await readBack(junk.sent, fresh.id), {
      ...TYPED,
      customerPhone: "call me",
      issues: (await readBack(refused.sent, hold.id)).issues,
    });
  });
});

describe("what the action is not", () => {
  it("returns nothing on any path", () => {
    // Every case above proves this by behaviour: `posted` fails if the action resolves instead of
    // throwing Next's redirect. This is the same claim read off the source, so a path added later that
    // answers a form with a value is caught by a suite that never posts to it.
    const body = functionBody(
      readSource(ACTION_SOURCE),
      "export async function pay",
    );

    assert.ok(!/\breturn\b/.test(body), body.slice(0, 200));
    assert.ok(
      readSource(ACTION_SOURCE).includes("): Promise<void> {"),
      "the action's signature does not promise nothing",
    );
  });

  it("cannot reach the database, and the rule that says so is the linter's", () => {
    const source = readSource(ACTION_SOURCE);

    assert.ok(
      !source.includes("@/db"),
      "the action imports the database layer",
    );

    const config = readSource(join(ROOT, "eslint.config.mjs"));

    assert.ok(config.includes("slotsync/server-actions"));
    assert.ok(config.includes("src/app/**/actions/*.ts"));
    assert.ok(
      config.includes(
        "A server action reaches the database through the service layer",
      ),
    );

    // And the rule is not a sentence in a config file: it fails the file it names.
    // Resolved by path rather than by require: eslint's own exports map does not offer its bin, and a
    // case that could not find the linter would be a case that proved nothing.
    const run = spawnSync(
      process.execPath,
      [
        join(ROOT, "node_modules", "eslint", "bin", "eslint.js"),
        "src/app/book/actions/pay.ts",
      ],
      { cwd: ROOT, encoding: "utf8" },
    );

    assert.equal(run.status, 0, run.stdout || run.stderr);
  });

  it("knows no provider, no endpoint and no wire format", () => {
    // Both halves of each provider relationship live in one module under src/services/payments, and an
    // action that named either provider would be a third place a wire fact could drift.
    const code = stripComments(readSource(ACTION_SOURCE));

    for (const needle of [
      "razorpay",
      "stripe",
      "https://",
      "api.",
      "Authorization",
    ]) {
      assert.ok(
        !code.toLowerCase().includes(needle.toLowerCase()),
        `the action names ${needle}`,
      );
    }
  });

  it("writes the refusal in exactly one place", () => {
    // Two invalid paths — the action's own parse and the service's, which ran inside the transaction that
    // wrote the claim — and one handler, so they cannot disagree about what a customer is sent back.
    const code = stripComments(readSource(ACTION_SOURCE));

    assert.equal(countOf(code, "writePaySubmission("), 1);
    assert.equal(countOf(code, "clearPaySubmission("), 1);
    // Declared once and called from the two invalid paths — the action's own parse and the service's,
    // which ran inside the transaction that wrote the claim.
    assert.equal(countOf(code, "backToPayStep("), 2);
  });
});
