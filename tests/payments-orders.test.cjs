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

// A bare national number, which is what the pay step collects and what the business's own region makes
// meaningful. The stored value is E.164 and the two are not the same string, so a case that compared
// them would be testing the harness.
const detailsOf = (marker) => ({
  customerName: `Customer ${marker}`,
  customerEmail: `${marker}@Example.COM`,
  customerPhone: "9876543210",
});

// The transport is an option and never an input field, so a case cannot smuggle one into the request
// the service is handed.
const pay = (holdId, { transport, ...overrides } = {}) =>
  placeOrder(
    { holdId, ...detailsOf("one"), ...overrides },
    { now: NOW, transport: transport ?? razorpay().transport },
  );

const razorpay = () => createRazorpayScript();
const stripe = () => createStripeScript();

const paymentsOf = async (bookingId) => {
  const rows = await db
    .select()
    .from(schema.payments)
    .where(eq(schema.payments.bookingId, bookingId));

  return rows;
};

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

// Two connections, established before the race rather than during it.
//
// Without this the race is real in the ledger and invisible to the measurement: the pool is warm with
// one client, so the first task runs to completion while the second is still connecting, and a
// connection is not a statement — the second task's span therefore starts after the first one's ends
// and `peakInFlight` reads one. The outcomes are still correct, which is exactly why the peak is
// asserted before anything about them: a race that passes its assertions without ever having been a
// race is the failure this helper prevents.
async function warmPool() {
  await Promise.all([
    db.transaction((tx) => tx.execute(sql`select 1 as warm_a`)),
    db.transaction((tx) => tx.execute(sql`select 1 as warm_b`)),
  ]);
}

before(async () => {
  await emptyEveryTable();
  await seedBusiness(KOLKATA);

  observed.haircut = await addService({
    name: "Haircut",
    durationMinutes: 60,
    price: 120000,
    currency: "INR",
  });
  // A second currency, because a suite that only ever charges rupees proves one branch of the routing
  // rule and calls it a proof of routing.
  observed.consult = await addService({
    name: "Consultation",
    durationMinutes: 30,
    price: 4500,
    currency: "USD",
  });
  // `services_price_non_negative` allows this and `payments_amount_positive` refuses it, so a free
  // service can be held and cannot be paid for. That is a catalogue offering the payment path cannot
  // honour, and the pay step says so with the booking page's own word rather than with a fault.
  observed.intro = await addService({
    name: "Introduction",
    durationMinutes: 15,
    price: 0,
    currency: "INR",
  });
});

after(close);

describe("the refusals that write nothing", () => {
  it("refuses a hold that is not there, and creates no row", async () => {
    await reset();

    const script = razorpay();
    const result = await placeOrder(
      { holdId: "11111111-2222-3333-4444-555555555555", ...detailsOf("ghost") },
      { now: NOW, transport: script.transport },
    );

    assert.deepEqual(result, { status: "refused", reason: "hold_not_found" });
    assert.deepEqual(script.requests, [], "no provider was asked");

    const ledger = await db.select().from(schema.payments);

