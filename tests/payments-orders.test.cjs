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

    assert.equal(ledger.length, 0, "a refused order writes no payment row");
  });

  it("refuses a hold that lapsed, one that was released and one already booked", async () => {
    for (const [label, overrides] of [
      // The sweep inside the transaction expires this one before the re-read, so the refusal is about
      // the row's own state and not about a sweep that happened to run earlier.
      ["lapsed", { holdExpiresAt: new Date(NOW.getTime() - 1) }],
      ["released", { status: "cancelled", holdExpiresAt: null }],
      ["expired", { status: "expired", holdExpiresAt: null }],
      // `bookings_confirmed_has_customer` requires all three details on a confirmed row, so this one
      // cannot be built the way a hold is: a booking that became a booking has a customer.
      [
        "booked",
        {
          status: "confirmed",
          holdExpiresAt: null,
          customerName: "Already Booked",
          customerEmail: "booked@example.com",
          customerPhone: "+919876543210",
        },
      ],
    ]) {
      await reset();

      const hold = await addHold(observed.haircut.id, overrides);
      const script = razorpay();
      const result = await placeOrder(
        { holdId: hold.id, ...detailsOf(label) },
        { now: NOW, transport: script.transport },
      );

      assert.equal(result.status, "refused", label);
      assert.equal(
        result.reason,
        "hold_ended",
        `${label}: which of the ended states it was is the hold page's answer, read off the row at the moment it is asked`,
      );
      assert.deepEqual(script.requests, [], label);
      assert.deepEqual(await paymentsOf(hold.id), [], `${label} wrote a row`);

      // And the sweep really did run for the lapsed one, rather than the refusal having been reached
      // without it.
      const row = await bookingOf(hold.id);

      assert.equal(
        row.status,
        label === "lapsed" ? "expired" : overrides.status,
        label,
      );
    }
  });

  it("refuses a hold expiring exactly at this instant, because strictly ahead is the rule", async () => {
    await reset();

    const hold = await addHold(observed.haircut.id, {
      holdExpiresAt: new Date(NOW),
    });
    const script = razorpay();
    const result = await placeOrder(
      { holdId: hold.id, ...detailsOf("edge") },
      { now: NOW, transport: script.transport },
    );

    assert.equal(result.status, "refused");
    assert.equal(result.reason, "hold_ended");
    assert.deepEqual(script.requests, []);
  });

  it("refuses a service whose price cannot be charged, before any details are stored", async () => {
    await reset();

    const hold = await addHold(observed.intro.id);
    const script = razorpay();
    const result = await placeOrder(
      { holdId: hold.id, ...detailsOf("free") },
      { now: NOW, transport: script.transport },
    );

    assert.equal(result.status, "refused");
    assert.equal(
      result.reason,
      "price_unavailable",
      "the booking page's own word for a price that cannot be used, reused rather than renamed",
    );
    assert.deepEqual(script.requests, []);
    assert.deepEqual(await paymentsOf(hold.id), []);

    const row = await bookingOf(hold.id);

    assert.equal(
      row.customerName,
      null,
      "nothing was stored for a charge that cannot happen",
    );
    assert.equal(row.status, "pending", "and the hold is untouched");
  });

  it("refuses details that do not validate, and stores none of them", async () => {
    for (const [label, overrides] of [
      ["an empty name", { customerName: "   " }],
      ["a name that is only digits", { customerName: "9876543210" }],
      ["an address with no domain", { customerEmail: "customer@" }],
      // Not "a number from the wrong region", which is not a refusal this validation makes: a bare
      // number is read in the business's own region with its trunk prefix stripped, so `02071234567` is
      // a valid Indian number, and a full E.164 number from anywhere is accepted as given. What is
      // refused is a number too short to be one, and a value that is not a number at all.
      ["a phone number too short to be one", { customerPhone: "987654321" }],
      ["a value that is not a phone number", { customerPhone: "call me" }],
    ]) {
      await reset();

      const hold = await addHold(observed.haircut.id);
      const script = razorpay();
      const result = await placeOrder(
        { holdId: hold.id, ...detailsOf("bad"), ...overrides },
        { now: NOW, transport: script.transport },
      );

      assert.equal(result.status, "invalid", label);
      assert.ok(result.issues.length > 0, label);

      // No value in an issue: a refusal that carried the digits it was given would put a phone number in
      // a log, which is the one place this feature promises not to.
      for (const issue of result.issues) {
        assert.deepEqual(
          Object.keys(issue).sort(),
          ["code", "message", "path"],
          label,
        );
        assert.ok(
          !issue.message.includes("9876543210"),
          `${label}: ${issue.message}`,
        );
        assert.ok(
          !issue.message.includes("987654321"),
          `${label}: ${issue.message}`,
        );
      }

      assert.deepEqual(script.requests, [], label);
      assert.deepEqual(await paymentsOf(hold.id), [], label);

      const row = await bookingOf(hold.id);

      assert.equal(row.customerEmail, null, `${label} stored something`);
      assert.equal(row.customerPhone, null, `${label} stored something`);
    }
  });
});

describe("the row a successful order writes", () => {
  it("takes the amount and the currency from the service row, and ignores one the caller supplies", async () => {
    await reset();

    const hold = await addHold(observed.haircut.id);
    const script = razorpay();
    const result = await placeOrder(
      {
        holdId: hold.id,
        ...detailsOf("payer"),
        // Not a field this service reads. Passing it is the point: a caller that supplies an amount is
        // not overridden or corrected, because there is nowhere to put one.
        amount: 1,
        currency: "USD",
        serviceId: observed.consult.id,
      },
      { now: NOW, transport: script.transport },
    );

    assert.equal(result.status, "ordered", JSON.stringify(result));
    assert.equal(result.order.amount, 120000, "the service row's price");
    assert.equal(
      result.order.currency,
      "INR",
      "and its currency, not the caller's",
    );
    assert.equal(result.order.provider, "razorpay");
    assert.ok(result.order.providerOrderId.startsWith("order_scripted_"));
    assert.equal(
      result.order.redirectUrl,
      null,
      "Razorpay's own script opens the checkout in place",
    );

    // What was actually sent, read off the wire rather than off the answer.
    assert.equal(script.requests.length, 1);
    const sent = JSON.parse(script.requests[0].body);

    assert.equal(sent.amount, 120000);
    assert.equal(sent.currency, "INR");
    assert.equal(
      sent.receipt,
      hold.id,
      "the booking id, which is the provider's reference",
    );
    assert.deepEqual(sent.notes, { booking_id: hold.id });

    const [row] = await paymentsOf(hold.id);

    assert.equal(row.amount, observed.haircut.price);
    assert.equal(row.currency, observed.haircut.currency);
    assert.equal(row.provider, "razorpay");
    assert.equal(row.status, "created");
    assert.equal(row.providerOrderId, result.order.providerOrderId);
    assert.equal(
      row.providerPaymentId,
      null,
      "nothing identifies a payment until somebody pays",
    );
    assert.equal(row.refundRequired, false);
    assert.equal(row.bookingId, hold.id);
    assert.equal(result.order.paymentId, row.id);
  });

  it("writes the three details, folded and canonicalised, on the row that already held the hold", async () => {
    await reset();

    const hold = await addHold(observed.haircut.id);
    const result = await pay(hold.id);

    assert.equal(result.status, "ordered", JSON.stringify(result));

    const row = await bookingOf(hold.id);

    assert.equal(row.customerName, "Customer one");
    assert.equal(
      row.customerEmail,
      "one@example.com",
      "lowercased, because one address is one row and the index cannot fold it",
    );
    assert.equal(
      row.customerPhone,
      "+919876543210",
      "E.164 in the business's own region, which is not the string the form carried",
    );
    assert.equal(
      row.status,
      "pending",
      "an order is not a confirmation: only a verified webhook does that",
    );
    assert.equal(
      row.holdExpiresAt.getTime(),
      LIVE_EXPIRY.getTime(),
      "and the hold's own expiry is untouched, so the customer still has the minutes they were given",
    );
  });

  it("routes a second currency to the other provider, and the row says which", async () => {
    await reset();

    const hold = await addHold(observed.consult.id);
    const script = stripe();
    const result = await placeOrder(
      { holdId: hold.id, ...detailsOf("dollar") },
      { now: NOW, transport: script.transport },
    );

    assert.equal(result.status, "ordered", JSON.stringify(result));
    assert.equal(result.order.provider, "stripe");
    assert.equal(result.order.amount, 4500);
    assert.equal(
      result.order.currency,
      "USD",
      "the ledger keeps the stored shape",
    );
    assert.ok(
      result.order.redirectUrl.startsWith("https://checkout.stripe.com/c/pay/"),
    );

    const [row] = await paymentsOf(hold.id);

    assert.equal(row.provider, "stripe");
    assert.equal(row.currency, "USD");

    // The wire is where the fold is visible: lowercase out, uppercase stored.
    const sent = new URLSearchParams(script.requests[0].body);

    assert.equal(sent.get("line_items[0][price_data][currency]"), "usd");
    assert.equal(sent.get("client_reference_id"), hold.id);
  });

  it("answers a second request with the order the first one made, and calls no provider again", async () => {
    await reset();

    const hold = await addHold(observed.haircut.id);
    const first = razorpay();
    const done = await pay(hold.id, { transport: first.transport });

    assert.equal(done.status, "ordered");

    const second = razorpay();
    const again = await pay(hold.id, { transport: second.transport });

    assert.equal(again.status, "already_ordered", JSON.stringify(again));
    assert.equal(again.payment.paymentId, done.order.paymentId);
    assert.equal(again.payment.providerOrderId, done.order.providerOrderId);
    assert.equal(again.payment.amount, done.order.amount);
    assert.deepEqual(
      second.requests,
      [],
      "the second request never reached a provider",
    );

    const rows = await paymentsOf(hold.id);

    assert.equal(
      rows.length,
      1,
      "one booking, one live payment row, however many times it is asked",
    );
    assert.equal(
      again.payment.redirectUrl,
      undefined,
      "a URL is used once and never persisted, so a second request cannot be handed one",
    );
  });
});

describe("two requests arriving together", () => {
  it("produces one payment row and one provider call, measured as concurrent", async () => {
    await reset();

    const hold = await addHold(observed.haircut.id);
    const script = razorpay();
    await warmPool();

    const raced = await inFlight([
      // No outer transaction: placeOrder opens its own, and that is the span this measurement needs.
      // Wrapping it would hold a second connection for the whole race and say nothing about the one that
      // matters.
      () =>
        placeOrder(
          { holdId: hold.id, ...detailsOf("raced") },
          { now: NOW, transport: script.transport },
        ),
      () =>
        placeOrder(
          { holdId: hold.id, ...detailsOf("raced") },
          { now: NOW, transport: script.transport },
        ),
    ]);

    // Concurrency measured before anything is claimed about it, because a race driven as two awaits in a
    // row proves nothing about a race and would still pass if this were rewritten as a loop.
    assert.ok(
      raced.peakInFlight > 1,
      `the two were never in the database at the same instant: peak ${raced.peakInFlight}`,
    );
    assert.equal(
      raced.unattributed,
      0,
      "a statement no task was credited with",
    );

    const outcomes = raced.results;

    assert.equal(outcomes.length, 2);

    const ordered = outcomes.filter((outcome) => outcome.status === "ordered");
    const already = outcomes.filter(
      (outcome) => outcome.status === "already_ordered",
    );

    assert.equal(ordered.length, 1, JSON.stringify(outcomes));
    assert.equal(already.length, 1, JSON.stringify(outcomes));

    const rows = await paymentsOf(hold.id);

    assert.equal(rows.length, 1, "one row, not one per request");
    assert.equal(already[0].payment.paymentId, rows[0].id);
    assert.equal(
      script.requests.length,
      1,
      "one provider call: the loser was stopped by the ledger before it could ask anybody for an order",
    );
  });

  it("stores one request's details and never a mixture of two", async () => {
    await reset();

    const hold = await addHold(observed.haircut.id);
    const script = razorpay();
    const first = {
      customerName: "First Customer",
      customerEmail: "first@example.com",
      customerPhone: "9876543210",
    };
    const second = {
      customerName: "Second Customer",
      customerEmail: "second@example.com",
      customerPhone: "9876543211",
    };

    await warmPool();

    const raced = await inFlight([
      () =>
        placeOrder(
          { holdId: hold.id, ...first },
          { now: NOW, transport: script.transport },
        ),
      () =>
        placeOrder(
          { holdId: hold.id, ...second },
          { now: NOW, transport: script.transport },
        ),
    ]);

    assert.ok(raced.peakInFlight > 1, `peak ${raced.peakInFlight}`);

    const row = await bookingOf(hold.id);
    const stored = {
      customerName: row.customerName,
      customerEmail: row.customerEmail,
      customerPhone: row.customerPhone,
    };

    // Which of the two won is a race and is not asserted. What is asserted is the rule that makes the
    // answer honest: the details on the row are one request's, complete, because the write belongs to the
    // request that holds the claim. A mixture — one request's name beside another's number — would be a
    // booking that describes nobody, and it is what the earlier ordering of these two writes could
    // produce, since both requests wrote all three columns before either reached the insert.
    const matches = [first, second].filter((candidate) =>
      Object.entries(candidate).every(
        ([key, value]) =>
          stored[key] === value ||
          (key === "customerPhone" && stored[key] === `+91${value}`),
      ),
    );

    assert.equal(
      matches.length,
      1,
      `the row holds a mixture: ${JSON.stringify(stored)}`,
    );

    const ordered = raced.results.find(
      (outcome) => outcome.status === "ordered",
    );

    assert.equal(ordered.order.amount, observed.haircut.price);
    assert.equal(script.requests.length, 1);
  });
});

describe("a provider that fails", () => {
  it("leaves the hold alive, the details stored and the retry one click away", async () => {
    for (const shape of [
      "timeout",
      "unreachable",
      "refused",
      "unavailable",
      "malformed",
    ]) {
      await reset();

      const hold = await addHold(observed.haircut.id);
      const script = razorpay();

      script.script(shape);

      const result = await placeOrder(
        { holdId: hold.id, ...detailsOf(shape) },
        { now: NOW, transport: script.transport },
      );

      assert.equal(
        result.status,
        "refused",
        `${shape}: ${JSON.stringify(result)}`,
      );
      assert.ok(
        ["timeout", "refused", "unavailable", "malformed"].includes(
          result.reason,
        ),
        `${shape} answered ${result.reason}`,
      );

      const row = await bookingOf(hold.id);

      assert.equal(row.status, "pending", `${shape}: the hold is still alive`);
      assert.equal(
        row.holdExpiresAt.getTime(),
        LIVE_EXPIRY.getTime(),
        `${shape}: and its expiry is untouched, so the minutes the customer was given were not spent on a failure`,
      );
      assert.equal(
        row.customerName,
        `Customer ${shape}`,
        `${shape}: the details are stored`,
      );
      assert.equal(row.customerEmail, `${shape}@example.com`, shape);
      assert.equal(row.customerPhone, "+919876543210", shape);

      // The claim is marked failed, which is what frees the way: `payments_booking_live_unique` excludes
      // failed rows by name, so the retry is not blocked by the attempt that was refused.
      const [attempt] = await paymentsOf(hold.id);

      assert.equal(attempt.status, "failed", shape);
      assert.equal(
        attempt.providerOrderId,
        null,
        `${shape}: no order was ever made`,
      );
      assert.equal(
        attempt.amount,
        observed.haircut.price,
        `${shape}: the attempt still says what was asked for`,
      );

      // And the retry is the same call, with the same details the customer already gave.
      const retry = razorpay();
      const second = await placeOrder(
        { holdId: hold.id, ...detailsOf(shape) },
        { now: NOW, transport: retry.transport },
      );

      assert.equal(
        second.status,
        "ordered",
        `${shape}: ${JSON.stringify(second)}`,
      );
      assert.equal(retry.requests.length, 1);

      const ledger = await paymentsOf(hold.id);

      assert.equal(
        ledger.length,
        2,
        "the refused attempt stays as a record beside the one that worked",
      );
      assert.equal(
        ledger.filter((payment) => payment.status !== "failed").length,
        1,
        "and exactly one of them is live",
      );
    }
  });

  it("keeps a provider's own sentence, and never a value from the response body", async () => {
    await reset();

    const hold = await addHold(observed.haircut.id);
    const script = razorpay();

    script.script("refused");

    const result = await placeOrder(
      { holdId: hold.id, ...detailsOf("message") },
      { now: NOW, transport: script.transport },
    );

    assert.equal(result.status, "refused");
    assert.equal(result.reason, "refused");
    assert.equal(result.message, "The amount must be at least INR 1.00");
  });

  it("refuses a currency the chosen provider will not charge, and writes no claim", async () => {
    await reset();

    // A code that is shaped like a currency and means nothing, inserted straight into the catalogue
    // because the service form's own validation would refuse it. This is the branch of the transaction
    // that a held booking cannot normally reach — `holdSlot` refuses `price_unavailable` for a currency
    // `Intl` does not know, so nothing gets held with one — and it is here because the branch exists and
    // a hand-built request or a row written before that rule can reach it.
    const odd = await addService({
      name: "Mystery",
      durationMinutes: 30,
      price: 5000,
      currency: "XYZ",
    });
    const hold = await addHold(odd.id);
    const script = stripe();

    const result = await placeOrder(
      { holdId: hold.id, ...detailsOf("odd") },
      { now: NOW, transport: script.transport },
    );

    assert.equal(result.status, "refused", JSON.stringify(result));
    assert.equal(result.reason, "refused");
    assert.equal(
      result.message,
      "Stripe cannot charge XYZ.",
      "the routing decision's own sentence, passed through unchanged rather than reworded here",
    );
    assert.deepEqual(script.requests, [], "no provider was asked");
    assert.deepEqual(
      await paymentsOf(hold.id),
      [],
      "no claim was written, so nothing has to be unwound and no provider holds an order for a charge that could never have been made",
    );

    const row = await bookingOf(hold.id);

    assert.equal(row.status, "pending", "the hold is untouched");
    assert.equal(
      row.customerName,
      null,
      "and the details belong to the request that holds the claim",
    );
  });
});

describe("how the transaction runs", () => {
  it("claims in one transaction and calls the provider after it commits", async () => {
    await reset();

    const hold = await addHold(observed.haircut.id);
    const script = razorpay();
    const { result, statements } = await countedStatements(() =>
      placeOrder(
        { holdId: hold.id, ...detailsOf("counted") },
        { now: NOW, transport: script.transport },
      ),
    );

    assert.equal(result.status, "ordered", JSON.stringify(result));

    const texts = textsOf(statements);
    const positionOf = (pattern) =>
      texts.findIndex((text) => pattern.test(text));
    const found = {
      firstBegin: positionOf(/^begin/i),
      // Parameterised, because the sweep sets the status through a bind parameter and a pattern that
      // looked for the literal 'expired' would never match the statement that actually ran.
      sweep: positionOf(/^update "bookings" set "status" = \$1/i),
      bookingRead: positionOf(
        /^select .* from "bookings" inner join "services"/i,
      ),
      settings: positionOf(/from "business_settings"/),
      savepoint: positionOf(/^savepoint/i),
      claim: positionOf(/^insert into "payments"/i),
      details: positionOf(/^update "bookings" set "customer_name"/i),
      firstCommit: positionOf(/^commit/i),
      writeBack: texts.findIndex(
        (text, index) =>
          index > positionOf(/^commit/i) && /^update "payments"/i.test(text),
      ),
    };

    for (const [name, index] of Object.entries(found)) {
      assert.ok(index >= 0, `${name} never ran: ${texts.join(" | ")}`);
    }

    // The order the soundness rests on. The sweep is first, so a hold that lapsed a moment ago is already
    // expired and its slot is back in the day. The booking and its service are read next, in one join, so
    // the amount and the status come from the same instant. The claim is inserted inside a savepoint, so
    // a collision leaves the transaction alive enough to read the row that won. The details are written
    // after the claim, so the request that holds the claim is the request whose details are stored. And
    // the provider is called after the commit, which is the whole reason the transaction ends here.
    assert.ok(
      found.firstBegin < found.sweep &&
        found.sweep < found.bookingRead &&
        found.bookingRead < found.settings &&
        found.settings < found.savepoint &&
        found.savepoint < found.claim &&
        found.claim < found.details &&
        found.details < found.firstCommit &&
        found.firstCommit < found.writeBack,
      `out of order: ${JSON.stringify(found)}`,
    );

    // The provider call is not a statement, so what proves it happened after the commit is the shape of
    // the run: two transactions, and nothing between them but the call. Eight statements in the first
    // transaction and three in the second — begin, the update, commit — with the provider's answer
    // already in hand when the second one starts.
    const begins = texts.filter((text) => /^begin/i.test(text)).length;
    const commits = texts.filter((text) => /^commit/i.test(text)).length;

    assert.equal(
      begins,
      2,
      "one transaction to claim, one to record the answer",
    );
    assert.equal(commits, 2);
    assert.equal(
      found.writeBack - found.firstCommit,
      2,
      `statements: ${texts.join(" | ")}`,
    );
    assert.equal(script.requests.length, 1);

    // The cost of the first transaction, recorded rather than described.
    assert.equal(
      found.firstCommit - found.firstBegin + 1,
      8,
      `statements in the claiming transaction: ${texts.slice(found.firstBegin, found.firstCommit + 1).join(" | ")}`,
    );
  });

  it("cannot be reached, because the database refuses to hold the row it throws for", async () => {
    // The service throws for a pending booking with no expiry, and treats it as a fault rather than a
    // refusal: a refusal would tell a customer something untrue about a database that is broken. What is
    // proved here is that the state cannot be written in the first place, so the throw is the second
    // defence behind `bookings_hold_invariant` and not the only one. A case that built the row by
    // dropping the constraint would be proving something about a database this application does not run
    // against.
    await reset();

    const insert = db
      .insert(schema.bookings)
      .values({
        serviceId: observed.haircut.id,
        startsAt: STARTS_AT,
        endsAt: ENDS_AT,
        status: "pending",
        holdExpiresAt: null,
      })
      .returning();

    await assert.rejects(
      () => insert,
      (error) => {
        // Drizzle wraps the driver error and leaves it on `cause`, so the SQLSTATE is read off that and
        // not off the wrapper: `error.code` is undefined, and an assertion on it fails for a reason that
        // has nothing to do with the constraint.
        const cause = error?.cause ?? error;

        assert.equal(cause.code, "23514", "a check violation");
        assert.equal(cause.constraint, "bookings_hold_invariant");

        return true;
      },
    );

    const held = await addHold(observed.haircut.id);

    await assert.rejects(
      () =>
        db.execute(
          sql`update "bookings" set "hold_expires_at" = null where "id" = ${held.id}`,
        ),
      (error) => {
        // Read off `cause` for the same reason as the insert above: the wrapper's own message is the
        // query text, and a pattern matched against it would be looking for the constraint name in the
        // wrong string.
        assert.equal(
          (error?.cause ?? error).constraint,
          "bookings_hold_invariant",
        );

        return true;
      },
      "and the same row cannot be edited into that state either",
    );
  });
});

describe("the two spellings of the provider names", () => {
  it("agree, so the enum and the interface cannot drift", async () => {
    // The database's enum is the authoritative spelling and `src/db` may not import from `src/services`,
    // so the interface's union is a second declaration of the same two names. Two declarations that have
    // to match are a case, not a coincidence.
    const inDatabase = await db.execute(
      sql`SELECT unnest(enum_range(NULL::payment_provider))::text AS name ORDER BY name`,
    );
    const enumValues = [...schema.payments.provider.enumValues].sort();

    assert.deepEqual(inDatabase.rows.map((row) => row.name).sort(), enumValues);
    assert.deepEqual(enumValues, ["razorpay", "stripe"]);

    // And the rows this suite wrote carry one of them, read back out of the database rather than out of
    // the answer the service gave.
    await reset();

    const hold = await addHold(observed.haircut.id);
    const result = await pay(hold.id);

    assert.equal(result.status, "ordered");

    const [row] = await paymentsOf(hold.id);

    assert.ok(enumValues.includes(row.provider), row.provider);
  });
});
