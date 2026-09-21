"use strict";

// Making an order: what the transaction claims, what happens after it commits, and what a failure
// leaves behind.
//
// The shape of this suite follows the claim the service makes. The first half is about refusals that
// write nothing at all. The middle is about the row a success writes — and the amount and currency on
// it come from the service row, which is proved by handing the caller a different amount and watching
// it be ignored. The last part is the two things that are easy to get wrong and impossible to see from
// one request in turn: two requests arriving together, measured rather than asserted to be concurrent,
// and a provider that fails, which has to leave the hold alive and the retry one click away.
//
// No case reaches a provider. Both are driven by the scripted transports the provider suites use, so
// what is being tested is this service's decisions and not somebody else's uptime.

const assert = require("node:assert/strict");
const { after, before, describe, it } = require("node:test");
const { eq, sql } = require("drizzle-orm");

// Registers the `@/` alias and the TypeScript loader. Explicit rather than inherited: the harness also
// installs it, so a file that requires the harness first works by accident and breaks the moment the
// require order changes for a reason of its own — as this one just did.
require("./support/load-typescript.cjs").install();

// The two provider scripts come first, and the order is load-bearing rather than tidy: each assigns its
// own obviously-fake credentials to `process.env` at require time, and `env` resolves the whole schema on
// first access and memoises it. The harness reaches the database and therefore `env`, so requiring it
// first would freeze an environment with no Razorpay variables in it and every construction below would
// answer `not_configured` — a suite that fails for the order of its own imports.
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
const {
  countedStatements,
  textsOf,
} = require("./support/count-statements.cjs");
const { inFlight } = require("./support/in-flight.cjs");

const { placeOrder } = require("@/services/payments/orders");

const KOLKATA = "Asia/Kolkata";

// One instant for the whole suite. Every hold expiry is expressed against it, so a case that needs a
// lapsed hold does not have to wait for one and a case that needs a live one cannot be flaked by a slow
// machine.
const NOW = new Date("2027-06-15T06:00:00.000Z");
const STARTS_AT = new Date("2027-06-20T05:00:00.000Z");
const ENDS_AT = new Date("2027-06-20T06:00:00.000Z");
const LIVE_EXPIRY = new Date(NOW.getTime() + 600_000);

const observed = {};

// A hold as the hold path writes one: pending, with an expiry, and with no customer yet, because the
// slot form carries a service and a start and nothing about a person. The three columns being null is
// what makes "all three were written" a real assertion later rather than a comparison against values the
// harness put there.
async function addHold(serviceId, overrides = {}) {
  const [row] = await db
    .insert(schema.bookings)
    .values({
      serviceId,
      startsAt: STARTS_AT,
      endsAt: ENDS_AT,
      status: "pending",
      holdExpiresAt: LIVE_EXPIRY,
      customerName: null,
      customerEmail: null,
      customerPhone: null,
      ...overrides,
    })
    .returning();

  return row;
}
