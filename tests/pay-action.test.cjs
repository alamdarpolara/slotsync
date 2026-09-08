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
