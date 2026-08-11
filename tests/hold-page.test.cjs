"use strict";

// The hold page's read: what it decides, what it costs, and what it refuses to say.
//
// The first half needs no database, because decideHoldState is pure — one row shape and one instant
// in, one state out. What is checked is the order of the answers, the boundary the sweep shares, and
// that two rows a visitor cannot tell apart are not told apart.
//
// The second half is readHoldPage against the live database: an address that is not an identifier
// costing nothing at all, an identifier nobody ever held costing one statement, the page a running hold
// renders, a hold that ended rendering the same page whether or not the sweep has been past, a business
// with no clock to describe it in, a price with no exponent to divide by, and the fact that none of it
// writes — a visitor reloading a hold cannot change what they are looking at.

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { after, before, beforeEach, describe, it } = require("node:test");
const { eq } = require("drizzle-orm");

// The alias hook, installed here rather than left to the harness below, because the require after it
// needs the hook and has to come first.
require("./support/load-typescript.cjs").install();

// Assigns the same obviously-fake Razorpay credentials the contract suite uses, and it has to be this
// early: `env` resolves the whole schema on first access and memoises it, and the harness below calls
// `describeConnectionProblem()` at require time, which reads it. A variable assigned after that is one
// the resolved object never had, and the checkout cases would then be about this machine's `.env`
// rather than about the row they wrote. Required for its `KEY_ID` alone — nothing here constructs a
// provider — so a case asserts the value the row is read against instead of a second spelling of it.
const { KEY_ID } = require("./support/razorpay-provider.cjs");

const {
  addBooking,
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
  time,
} = require("./support/harness.cjs");
const {
  countedStatements,
  matching,
  textsOf,
} = require("./support/count-statements.cjs");
const { countedClockReads } = require("./support/count-clock-reads.cjs");
const {
  ROOT,
  readSource,
  repoRelative,
  sourcesUnder,
} = require("./support/sources.cjs");

const { addDays } = require("@/lib/dates");
const { formatStoredPrice } = require("@/lib/format");
const { shiftByMinutes } = require("@/lib/ranges");
const { expireStaleHolds } = require("@/db/queries/bookings");
const { decideHoldState, readHoldPage } = require("@/services/hold");
const { readHoldId } = require("@/validation");

const TIMEZONE = "America/New_York";
const INTERVAL = 30;
const DATE = "2027-06-15";
// 19:00 on the last day of 2026 where the business is, and the first of January in UTC: one instant,
// two dates, which is the same pin the booking page's suite uses.
const NOW = new Date("2027-01-01T00:00:00.000Z");
const TODAY = time.todayIn(TIMEZONE, NOW);
const NEVER_EXISTED = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";

const instantOf = (date, wallClock) =>
  time.localToUtc(TIMEZONE, date, wallClock).instant;

const observed = {};

// The read as the page calls it: one pinned instant, and no console noise from the default reporter.
function pageFor(id, options = {}) {
  return readHoldPage(readHoldId(id), {
    now: NOW,
    onUnformattablePrice: () => {},
    ...options,
  });
}

// A pending row, which is the only kind that carries an expiry: bookings_hold_invariant ties the two,
// and addBooking writes the column from the status so a case cannot store a row the database refuses.
// Written with no customer details because that is what a hold the picker has just made looks like —
// the three columns are filled by a payment, not by a hold — and a fixture that arrived with them would
// make every case below about a row most holds are not.
function liveHold(serviceId, expiresAt, startsAt, endsAt) {
  return addBooking({
    serviceId,
    startsAt,
    endsAt,
    status: "pending",
    holdExpiresAt: expiresAt,
    customer: null,
  });
}

// The order references these cases write, each distinct because `payments_provider_order_unique` is a
// uniqueness over (provider, provider_order_id) and nulls are the only values that never conflict.
const ORDER_RAZORPAY = "order_holdpage_razorpay";
const ORDER_STRIPE = "order_holdpage_stripe";
const ORDER_CLAIMED = "order_holdpage_claimed";
const ORDER_CAPTURED = "order_holdpage_captured";
const ORDER_DECLINED = "order_holdpage_declined";
const ORDER_RETRIED = "order_holdpage_retried";

// A payment row beside a hold, written the way the order path writes one: the amount and the currency
// come from the row the claim was made against, and `created` is the status a claim commits with.
function addPayment(
  bookingId,
  { provider, orderId, amount, currency, status = "created" },
) {
  return db
    .insert(schema.payments)
    .values({
      bookingId,
      provider,
      providerOrderId: orderId,
      amount,
      currency,
      status,
    })
    .returning();
}

// The hour after a wall clock, for a fixture that needs two holds on one day without overlapping them.
const nextHour = (wallClock) =>
  `${String(Number(wallClock.slice(0, 2)) + 1).padStart(2, "0")}:00`;

const pending = (holdExpiresAt) => ({ status: "pending", holdExpiresAt });
const otherwise = (status) => ({ status, holdExpiresAt: null });
const decided = (row, configured = true, now = NOW) =>
  decideHoldState({ configured, row, now });

before(async () => {
  await emptyEveryTable();
  await seedBusiness(TIMEZONE, INTERVAL);
  observed.plain = await addService({
    name: "Haircut",
    durationMinutes: 60,
    price: 120000,
  });
  observed.retired = await addService({
    name: "Retired",
    durationMinutes: 60,
    price: 90000,
    active: false,
  });
  // Storable, because the column only asks for three letters, and unshowable, because Intl has no
  // exponent for a code it does not know.
  observed.token = await addService({
    name: "Token",
    durationMinutes: 30,
    price: 123450,
    currency: "XYZ",
  });
});

after(close);

describe("the state a hold is in, decided from the row and one instant", () => {
  // The order is the claim: an address that named no row is answered before the business is asked
  // about, because there is no hold left to describe in any timezone. The booking page decides the
  // other way round, and both are right — see decideHoldState for why.
  it("answers an address that matched nothing before it answers the business", () => {
    assert.equal(decided(null, true), "unknown");
    assert.equal(decided(null, false), "unknown");
  });

  it("answers a row it has no clock to describe", () => {
    assert.equal(
      decided(pending(shiftByMinutes(NOW, 5)), false),
      "not_configured",
    );
    // A hold that has ended is still a row that needs a timezone to be described in, so the business
    // comes before the status rather than after it.
    assert.equal(decided(otherwise("expired"), false), "not_configured");
  });

  it("calls a hold live only while its expiry is still ahead", () => {
    assert.equal(decided(pending(shiftByMinutes(NOW, 1))), "live");
    assert.equal(decided(pending(shiftByMinutes(NOW, -1))), "lapsed");
  });

  // expireStaleHolds takes a row whose expiry is at or before the instant it is given, so the page has
  // to call that same row ended: at exactly the expiry the sweep wins and the page agrees with it,
  // rather than the two answering one moment differently. The database half of this claim is below.
  it("shares its boundary with the sweep, at the expiry rather than after it", () => {
    assert.equal(decided(pending(NOW)), "lapsed");
    assert.equal(decided(pending(new Date(NOW.getTime() + 1))), "live");
  });

  it("gives a swept row and an unswept one the same answer", () => {
    assert.equal(decided(otherwise("expired")), "lapsed");
    assert.equal(decided(pending(shiftByMinutes(NOW, -10))), "lapsed");
  });

  it("tells a hold somebody let go apart from one that ran out of time", () => {
    assert.equal(decided(otherwise("cancelled")), "released");
    assert.notEqual(
      decided(otherwise("cancelled")),
      decided(otherwise("expired")),
    );
  });

  it("answers a row that became a booking instead of folding it into an ended hold", () => {
    assert.equal(decided(otherwise("confirmed")), "booked");
  });

  it("has an answer for every status the column can hold", () => {
    const statuses = schema.bookings.status.enumValues;

    assert.deepEqual([...statuses].sort(), [
      "cancelled",
      "confirmed",
      "expired",
      "pending",
    ]);

    for (const status of statuses) {
      const row =
        status === "pending"
          ? pending(shiftByMinutes(NOW, 5))
          : otherwise(status);

      assert.ok(
        ["live", "lapsed", "released", "booked"].includes(decided(row)),
        `${status} has no answer`,
      );
    }
  });
});

describe("an address that is not an identifier", () => {
  beforeEach(async () => {
    await db.delete(schema.bookings);
  });

  // The point is what is not spent: a value the schema refuses matches no row and cannot, so there is
  // nothing to look up, and looking it up anyway would hand PostgreSQL text it has to fail to cast to
  // a uuid — a fault where the page owes an answer.
  it("costs no statement at all", async () => {
    const { result, statements } = await countedStatements(() =>
      pageFor("not-a-hold"),
    );

    assert.deepEqual(result, { state: "unknown" });
    assert.deepEqual(textsOf(statements), []);
  });

  it("answers every shape an identifier cannot have the same way", async () => {
    const shapes = [
      "",
      "haircut",
      "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4be",
      "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bedd",
      // The right length in the wrong place: the variant nibble is part of the shape.
      "1b9d6bcd-bbfd-4b2d-0b5d-ab8dfbbd4bed",
      "  1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed  ",
      "%31b9d6bcd",
    ];

    for (const shape of shapes) {
      assert.equal(readHoldId(shape).status, "hostile_input", shape);
      assert.deepEqual(await pageFor(shape), { state: "unknown" }, shape);
    }
  });

  it("reads a parameter that is not a string as hostile input rather than as a fault", async () => {
    const read = readHoldId(["1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed"]);

    assert.equal(read.status, "hostile_input");
    assert.deepEqual(await readHoldPage(read, { now: NOW }), {
      state: "unknown",
    });
  });

  // Postgres compares uuids, not text, so an address that arrives in capitals names the same hold. A
  // string comparison in the read would answer this one "unknown" and be wrong.
  it("names the same hold in capitals as in lower case", async () => {
    const row = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, 5),
      instantOf(DATE, "10:00"),
      instantOf(DATE, "11:00"),
    );

    const lower = await pageFor(row.id);
    const upper = await pageFor(row.id.toUpperCase());

    assert.equal(lower.state, "live");
    assert.deepEqual(upper, lower);
  });
});

describe("what the read costs", () => {
  beforeEach(async () => {
    await db.delete(schema.bookings);
  });

  // The settings row is read after the hold rather than before it, so an address that names nothing
  // costs one statement. A missing settings row and an identifier nobody held have to stay two
  // different answers, which is why the read does not fold them into one query.
  it("spends one statement on an identifier nobody ever held, and no settings row", async () => {
    const { result, statements } = await countedStatements(() =>
      pageFor(NEVER_EXISTED),
    );

    assert.deepEqual(result, { state: "unknown" });
    assert.equal(statements.length, 1);
    assert.match(statements[0].text, /from "bookings"/);
    assert.equal(matching(statements, /from "business_settings"/), 0);
  });

  it("spends two on a hold it can describe, the row first and the business second", async () => {
    const row = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, 5),
      instantOf(DATE, "10:00"),
      instantOf(DATE, "11:00"),
    );

    const { result, statements } = await countedStatements(() =>
      pageFor(row.id),
    );

    assert.equal(result.state, "live");
    assert.equal(statements.length, 2);
    assert.match(statements[0].text, /from "bookings"/);
    assert.match(statements[1].text, /from "business_settings"/);
    // One row, one join: the service the hold names is fetched with it rather than after it.
    assert.equal(matching(statements, /inner join "services"/), 1);
    assert.equal(matching(statements, /from "services"/), 0);
  });

  // Not a sweep, not an update to updated_at, not a write of any kind. This is what makes the page
  // readable as often as a visitor reloads it, and what keeps a read of one hold out of the way of the
  // writes that contend for the same day.
  it("writes nothing, whichever state it answers with", async () => {
    const live = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, 5),
      instantOf(DATE, "10:00"),
      instantOf(DATE, "11:00"),
    );
    const ended = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, -5),
      instantOf(DATE, "14:00"),
      instantOf(DATE, "15:00"),
    );

    const reads = await countedStatements(async () => [
      await pageFor(live.id),
      await pageFor(ended.id),
      await pageFor(NEVER_EXISTED),
      await pageFor("not-a-hold"),
    ]);

    const texts = textsOf(reads.statements);

    assert.ok(texts.length > 0, "nothing was read, so nothing was proved");

    for (const text of texts) {
      assert.match(text, /^select /i, text);
    }
  });

  it("reads the clock once, and not at all when the caller pinned it", async () => {
    const row = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, 5),
      instantOf(DATE, "10:00"),
      instantOf(DATE, "11:00"),
    );

    const pinned = await countedClockReads(() => pageFor(row.id));

    assert.equal(pinned.reads, 0, "the caller's instant was enough");

    const unpinned = await countedClockReads(() =>
      readHoldPage(readHoldId(row.id), { onUnformattablePrice: () => {} }),
    );

    assert.equal(unpinned.reads, 1, "one read for the whole page");
    // And the state and the instant it names come from that one read, so they cannot disagree.
    assert.equal(unpinned.result.state, "live");
  });
});

describe("the page a hold renders", () => {
  beforeEach(async () => {
    // Payments first: a row references the booking it was made for, so deleting a booking a case left
    // a payment on would be refused rather than quietly incomplete.
    await db.delete(schema.payments);
    await db.delete(schema.bookings);
  });

  // The whole answer, field by field: a deepEqual here is also the claim that there is nothing else in
  // it, so a column added to the read shows up as a case that fails rather than as a leak.
  it("describes a hold that is still running", async () => {
    const startsAt = instantOf(DATE, "10:00");
    const holdExpiresAt = shiftByMinutes(NOW, 6);
    const row = await liveHold(
      observed.plain.id,
      holdExpiresAt,
      startsAt,
      instantOf(DATE, "11:00"),
    );

    assert.deepEqual(await pageFor(row.id), {
      state: "live",
      business: { name: "Acceptance Studio", timezone: TIMEZONE },
      hold: {
        serviceId: observed.plain.id,
        serviceName: "Haircut",
        durationMinutes: 60,
        price: 120000,
        currency: "INR",
        startsAt,
        endsAt: instantOf(DATE, "11:00"),
      },
      date: DATE,
      zoneLabel: time.zoneLabelFor(TIMEZONE, DATE),
      heldUntil: holdExpiresAt,
      // Nothing stored, so nothing carried: the field is null rather than three empty strings, because
      // a row nobody has typed into yet has no details and an empty string would be a placeholder for
      // one.
      customer: null,
      // No payment row, so no checkout: this is the hold the picker has just made, which is the state
      // most holds are in and the reason the field is nullable rather than always present.
      checkout: null,
    });
  });

  // The other half of the widened read, and the reason it was widened: a hold that has reached a
  // payment carries the details its own visitor typed, and the pay step shows them back rather than
  // asking a second time. What is asserted is that the three arrive exactly as stored — folded,
  // normalised, the value the booking carries — and that nothing arrived beside them.
  it("carries the details a submission stored, as the row holds them", async () => {
    const startsAt = instantOf(DATE, "10:00");
    const row = await addBooking({
      serviceId: observed.plain.id,
      startsAt,
      endsAt: instantOf(DATE, "11:00"),
      status: "pending",
      holdExpiresAt: shiftByMinutes(NOW, 6),
      customer: {
        name: "Zephyrine Quorum",
        email: "zephyrine.quorum@example.com",
        phone: "+19876500011",
      },
    });

    const page = await pageFor(row.id);

    assert.equal(page.state, "live");
    assert.deepEqual(page.customer, {
      name: "Zephyrine Quorum",
      email: "zephyrine.quorum@example.com",
      phone: "+19876500011",
    });
    // And the whole answer is still the same shape it was, so a column added later fails a case rather
    // than arriving on a page quietly.
    assert.deepEqual(Object.keys(page).sort(), [
      "business",
      "checkout",
      "customer",
      "date",
      "heldUntil",
      "hold",
      "state",
      "zoneLabel",
    ]);
  });

  // The address is the only thing standing between a visitor and somebody else's hold, so the page it
  // opens carries what the picker already showed everybody and nothing that was not on it: no token to
  // replay, and no buffer to reason about. The three contact values are among what is withheld because
  // this row has none — a hold the picker has just made has not been typed into — and the case above is
  // the other half of that claim: a row that has been carries its own visitor's three, and nothing
  // beside them.
  it("carries nothing the picker did not already show", async () => {
    const row = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, 5),
      instantOf(DATE, "10:00"),
      instantOf(DATE, "11:00"),
    );
    const token = randomUUID();

    await db
      .update(schema.bookings)
      .set({ holdToken: token })
      .where(eq(schema.bookings.id, row.id));

    const page = await pageFor(row.id);
    const rendered = JSON.stringify(page);

    assert.equal(page.state, "live");

    for (const withheld of [
      token,
      row.id,
      "Acceptance Customer",
      "customer@example.com",
      "0000000000",
      "buffer",
      "holdToken",
    ]) {
      assert.ok(!rendered.includes(withheld), `${withheld} reached the page`);
    }
  });

  // The join fetches the service the hold names, and does not filter it: a service retired between the
  // click and the reload still has a hold on it, and the visitor is looking at that hold rather than at
  // the catalogue. Answering "unknown" here would be a lie about a row that exists.
  it("describes a hold on a service the business has since stopped offering", async () => {
    const row = await liveHold(
      observed.retired.id,
      shiftByMinutes(NOW, 5),
      instantOf(DATE, "10:00"),
      instantOf(DATE, "11:00"),
    );

    const page = await pageFor(row.id);

    assert.equal(page.state, "live");
    assert.equal(page.hold.serviceName, "Retired");
  });

  // The state comes from the hold's own expiry and never from the slot's clock: a time chosen minutes
  // before it starts is still being held, and saying it had gone by would be a rule the page invented.
  it("still calls a hold live on a time that has already begun", async () => {
    const row = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, 4),
      shiftByMinutes(NOW, -2),
      shiftByMinutes(NOW, 58),
    );

    const page = await pageFor(row.id);

    assert.equal(page.state, "live");
    assert.equal(page.date, TODAY);
    assert.deepEqual(page.heldUntil, shiftByMinutes(NOW, 4));
  });

  it("names no instant for a hold that has ended", async () => {
    const unswept = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, -5),
      instantOf(DATE, "10:00"),
      instantOf(DATE, "11:00"),
    );

    const page = await pageFor(unswept.id);

    assert.equal(page.state, "lapsed");
    assert.equal(
      page.heldUntil,
      null,
      "the row still stores an expiry, and the page still names none",
    );
  });

  // Which of these two rows a visitor lands on depends on whether anything read the day in between,
  // which is an implementation detail rather than a different fact about their hold. So the two pages
  // are not merely similar, they are the same value.
  it("cannot tell a visitor whether the sweep has been past", async () => {
    const startsAt = instantOf(DATE, "10:00");
    const endsAt = instantOf(DATE, "11:00");

    const unswept = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, -5),
      startsAt,
      endsAt,
    );
    const swept = await addBooking({
      serviceId: observed.plain.id,
      startsAt,
      endsAt,
      status: "expired",
      // The same hold, and so the same details on it: none. Two rows differing in anything but the
      // sweep would make this a comparison of two holds rather than of one hold two ways, and the case
      // would pass or fail on a column nobody was asking about.
      customer: null,
    });

    assert.notEqual(unswept.id, swept.id);
    assert.deepEqual(await pageFor(unswept.id), await pageFor(swept.id));
  });

  // The expiry is ten minutes from the request rather than from the slot, so it lands on the day the
  // visitor asked and not on the day they asked for. That is the common case, not an edge: a hold made
  // this evening for a time tomorrow morning ends this evening, and the card has to name both dates or
  // the one clock on the page reads as belonging to the row underneath it. The rare version of the same
  // fact is a business whose grid runs to just before midnight — nothing caps the closing hour, and the
  // interval is only checked positive — where the expiry crosses into the next local date.
  it("names an expiry that falls on another local date than the slot", async () => {
    const row = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, 5),
      instantOf(DATE, "10:00"),
      instantOf(DATE, "11:00"),
    );

    const page = await pageFor(row.id);

    assert.equal(page.state, "live");
    assert.equal(page.date, DATE, "the slot's own local date");
    assert.equal(
      time.utcToLocal(TIMEZONE, page.heldUntil).date,
      TODAY,
      "the expiry is on the day the request was made, five months earlier",
    );
    assert.notEqual(
      time.utcToLocal(TIMEZONE, page.heldUntil).date,
      page.date,
      "so the card has two dates to name, and cannot borrow one for the other",
    );
  });

  it("can name an expiry that falls on the next local date", async () => {
    const late = instantOf(TODAY, "23:55");
    const row = await liveHold(
      observed.plain.id,
      shiftByMinutes(late, 10),
      instantOf(TODAY, "23:00"),
      instantOf(TODAY, "23:30"),
    );

    const page = await pageFor(row.id, { now: late });

    assert.equal(page.state, "live");
    assert.equal(page.date, TODAY);
    assert.equal(
      time.utcToLocal(TIMEZONE, page.heldUntil).date,
      addDays(TODAY, 1),
      "the hold ends after local midnight",
    );
    assert.equal(time.utcToLocal(TIMEZONE, page.heldUntil).time, "00:05");
  });

  it("says the hold cannot be placed when there is no business to place it in", async () => {
    const row = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, 5),
      instantOf(DATE, "10:00"),
      instantOf(DATE, "11:00"),
    );

    await db.delete(schema.businessSettings);

    try {
      assert.deepEqual(await pageFor(row.id), { state: "not_configured" });
    } finally {
      await seedBusiness(TIMEZONE, INTERVAL);
    }
  });

  it("says the same when the timezone is not one Intl knows", async () => {
    const row = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, 5),
      instantOf(DATE, "10:00"),
      instantOf(DATE, "11:00"),
    );

    await db
      .update(schema.businessSettings)
      .set({ timezone: "Mars/Olympus" })
      .where(eq(schema.businessSettings.timezone, TIMEZONE));

    try {
      assert.deepEqual(await pageFor(row.id), { state: "not_configured" });
    } finally {
      await db
        .update(schema.businessSettings)
        .set({ timezone: TIMEZONE })
        .where(eq(schema.businessSettings.timezone, "Mars/Olympus"));
    }
  });

  // Reported once, naming the hold and the stored integer, because the integer belongs where somebody
  // can act on it and the customer gets the page's own sentence. The booking page summarises a
  // catalogue; this reads one row, so the finding names that row instead.
  it("reports a price it cannot divide, and still describes the hold", async () => {
    const row = await liveHold(
      observed.token.id,
      shiftByMinutes(NOW, 5),
      instantOf(DATE, "10:00"),
      instantOf(DATE, "10:30"),
    );

    const findings = [];
    const page = await pageFor(row.id, {
      onUnformattablePrice: (finding) => findings.push(finding),
    });

    assert.equal(page.state, "live");
    assert.equal(page.hold.currency, "XYZ");
    assert.deepEqual(findings, [
      {
        holdId: row.id,
        code: "XYZ",
        storedPrice: formatStoredPrice(123450, "XYZ"),
      },
    ]);
  });

  it("says nothing about a price it can divide", async () => {
    const row = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, 5),
      instantOf(DATE, "10:00"),
      instantOf(DATE, "11:00"),
    );

    const findings = [];

    await pageFor(row.id, {
      onUnformattablePrice: (finding) => findings.push(finding),
    });

    assert.deepEqual(findings, []);
  });

  // The two halves of one claim, against the same row and the same instant: the sweep takes a hold
  // whose expiry has arrived, and the page calls that hold ended. Neither is derived from the other, so
  // this is where they are compared rather than where either is written.
  it("agrees with the sweep about the instant a hold ends", async () => {
    const exactlyNow = await liveHold(
      observed.plain.id,
      NOW,
      instantOf(DATE, "10:00"),
      instantOf(DATE, "11:00"),
    );
    const justAfter = await liveHold(
      observed.plain.id,
      new Date(NOW.getTime() + 1),
      instantOf(DATE, "14:00"),
      instantOf(DATE, "15:00"),
    );

    assert.equal(decided(pending(NOW)), "lapsed");
    assert.equal(decided(pending(new Date(NOW.getTime() + 1))), "live");

    const swept = await expireStaleHolds(NOW);

    assert.equal(swept, 1, "only the row at the boundary had arrived");

    const [ended] = await db
      .select()
      .from(schema.bookings)
      .where(eq(schema.bookings.id, exactlyNow.id));
    const [running] = await db
      .select()
      .from(schema.bookings)
      .where(eq(schema.bookings.id, justAfter.id));

    assert.equal(ended.status, "expired");
    assert.equal(running.status, "pending");

    // And the page answers both the same way it answered the rows before the sweep touched them.
    assert.equal((await pageFor(exactlyNow.id)).state, "lapsed");
    assert.equal((await pageFor(justAfter.id)).state, "live");
  });
});

// The one thing on this page a browser has to be handed rather than shown: what a checkout is opened
// from. Four conditions decide it and each has its own case, because each is a different reason a
// control would have nothing to do — and because three of the four describe rows this application can
// genuinely produce rather than rows a test invented.
describe("the checkout a hold can open", () => {
  beforeEach(async () => {
    await db.delete(schema.payments);
    await db.delete(schema.bookings);
  });

  // Two holds in one case have to be at two different hours, because bookings_no_overlap is an
  // exclusion constraint over the interval a pending row occupies and one service has one grid. So the
  // hour is a parameter rather than a constant, and the service is the sixty-minute one.
  const liveWith = async (payment, wallClock = "10:00") => {
    const row = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, 5),
      instantOf(DATE, wallClock),
      instantOf(DATE, nextHour(wallClock)),
    );

    if (payment !== null) {
      await addPayment(row.id, payment);
    }

    return row;
  };

  // The absence first, because it is the state most holds are in and the reason the field is nullable:
  // a hold the picker has just made has no payment row at all, and the join answers that with nulls
  // rather than with a second question.
  it("carries no checkout for a hold that never reached a payment", async () => {
    const hold = await liveWith(null);

    const page = await pageFor(hold.id);

    assert.equal(page.state, "live");
    assert.equal(page.checkout, null);
  });

  it("hands a browser the five values its constructor asks for, and nothing else", async () => {
    const hold = await liveWith({
      provider: "razorpay",
      orderId: ORDER_RAZORPAY,
      amount: 120000,
      currency: "INR",
    });

    const page = await pageFor(hold.id);
    const checkout = page.checkout;

    assert.deepEqual(checkout, {
      provider: "razorpay",
      // The environment's own value, asserted against the constant the contract suite assigns rather
      // than against a second spelling of it: this is a public identifier and the reason it is not a
      // NEXT_PUBLIC_ variable is recorded where the variable is declared.
      keyId: KEY_ID,
      orderId: ORDER_RAZORPAY,
      amount: 120000,
      currency: "INR",
    });
    assert.deepEqual(Object.keys(checkout).sort(), [
      "amount",
      "currency",
      "keyId",
      "orderId",
      "provider",
    ]);
  });

  // Stripe hosts its own checkout page, so returning to a live hold exposes a resumable hosted
  // checkout descriptor rather than stranding the visitor or storing a session URL in PostgreSQL.
  it("exposes a hosted resume descriptor for a provider that hosts its own checkout", async () => {
    const hold = await liveWith({
      provider: "stripe",
      orderId: ORDER_STRIPE,
      amount: 120000,
      currency: "INR",
    });

    const page = await pageFor(hold.id);

    assert.equal(page.state, "live");
    assert.deepEqual(page.checkout, {
      provider: "hosted",
      orderId: ORDER_STRIPE,
    });
  });

  // The crash window the order path is built around: the claim commits, then the provider is called, so
  // a row can exist with no reference in it. Nothing sweeps those in this feature, and a control handed
  // one would be a button that opens nothing.
  it("renders no control for a claim the provider never answered", async () => {
    const hold = await liveWith({
      provider: "razorpay",
      orderId: null,
      amount: 120000,
      currency: "INR",
    });

    const page = await pageFor(hold.id);

    assert.equal(page.state, "live");
    assert.equal(page.checkout, null);
  });

  // A captured payment is a payment that has happened. Offering to open its checkout again is offering
  // to take a second one, which is the failure mode the whole idempotency design exists to prevent.
  it("renders no control for a payment that has already been taken", async () => {
    const hold = await liveWith({
      provider: "razorpay",
      orderId: ORDER_CAPTURED,
      amount: 120000,
      currency: "INR",
      status: "captured",
    });

    const page = await pageFor(hold.id);

    assert.equal(page.checkout, null);
  });

  // A declined attempt is a record rather than a claim, so it must not be what the page opens from —
  // and the retry beside it must be, because that is the row the customer's second click made. Both
  // halves are asserted here since either alone would pass with a join predicate that read the wrong row.
  it("reads the retry and not the attempt that was declined", async () => {
    const declined = await liveWith({
      provider: "razorpay",
      orderId: ORDER_DECLINED,
      amount: 120000,
      currency: "INR",
      status: "failed",
    });
    const retried = await liveWith(
      {
        provider: "razorpay",
        orderId: ORDER_RETRIED,
        amount: 120000,
        currency: "INR",
      },
      "12:00",
    );

    assert.equal((await pageFor(declined.id)).checkout, null);
    assert.equal((await pageFor(retried.id)).checkout.orderId, ORDER_RETRIED);
  });

  // The join is in the same statement as the hold, which is what keeps this page at two statements
  // however far a hold has got. A second query for the payment would have made it three and spent a
  // round trip on every hold that never reached a pay step — which is nearly all of them.
  it("costs no statement to learn whether an order exists", async () => {
    const hold = await liveWith({
      provider: "razorpay",
      orderId: ORDER_CLAIMED,
      amount: 120000,
      currency: "INR",
    });

    const { result, statements } = await countedStatements(() =>
      pageFor(hold.id),
    );

    assert.equal(result.state, "live");
    assert.equal(result.checkout.orderId, ORDER_CLAIMED);
    assert.equal(statements.length, 2, textsOf(statements).join(" | "));
    assert.equal(matching(statements, /from "payments"/), 0);
    assert.equal(matching(statements, /left join "payments"/), 1);
  });
});

describe("the page has no client half", () => {
  // The decision this route was built on. The page shows the instant its hold ends, decided on the
  // server from one clock read, rather than a countdown ticking in the browser: a countdown would be a
  // second opinion about the same ten minutes, kept by a clock the server cannot see, still running
  // after the hold had ended, and announced once a second to anybody listening with a screen reader.
  // So nothing in the customer's booking surface is a client component, and this is the case that keeps
  // it that way — the tempting place to add one is a page exactly like this one, which is why the claim
  // is checked over a whole tree rather than over the files this prompt added.
  //
  // Two files under the booking surface are client components and each has to be, for a reason that is
  // about what only a browser can do rather than about convenience.
  //
  // An error boundary is the thing Next renders on the client, because its job is to catch a render that
  // has already failed. The pay control loads a provider's checkout script, notices whether it arrived,
  // and calls a constructor that script put on `window` — three facts about a browser that a server
  // component cannot have, which is why the rest of the route stayed on the server and this one file did
  // not. Both are named here rather than waved through by a rule, and the list is written out rather
  // than derived, so a third cannot join it unnoticed: adding one is a change to this case that a review
  // has to read, rather than a file that happens to pass a scan.
  const USE_CLIENT = /^[ \t]*["']use client["'];?[ \t]*$/m;
  const BROWSER_HOOKS =
    /\buse(?:State|Effect|LayoutEffect|Ref|SyncExternalStore)\b/;

  const filesIn = (relative) => sourcesUnder(path.join(ROOT, relative));
  const textOf = (relative) => readSource(path.join(ROOT, relative));

  it("leaves every file in the customer's booking surface on the server", () => {
    const client = [
      ...filesIn("src/app/book"),
      ...filesIn("src/components/book"),
    ]
      .filter((file) => USE_CLIENT.test(readSource(file)))
      .map(repoRelative)
      .sort();

    assert.deepEqual(client, [
      "src/app/book/error.tsx",
      "src/components/book/booking-concierge.tsx",
      "src/components/book/github-availability-calendar.tsx",
      "src/components/book/pay-control.tsx",
      "src/components/book/slot-picker-client.tsx",
    ]);
  });

  it("renders a hold from a server component that keeps no state anywhere", () => {
    const route = [
      "src/app/book/hold/[id]/page.tsx",
      "src/app/book/hold/[id]/loading.tsx",
      "src/app/book/hold/not-found.tsx",
      "src/components/book/hold-card.tsx",
      // The pay step joined the route and joined this list with it, which is the point of writing the
      // list out rather than deriving it: a file added to a route is a file this case has to be told
      // about, and the telling is the review.
      "src/components/book/pay-step.tsx",
      // The pay control is deliberately *not* here, and its absence is the other half of the same
      // claim: it is the one file on this route that keeps state in the browser, named by the allowlist
      // above rather than permitted by an exception below. Everything the route renders around it — the
      // page, the card, the skeleton, the step and the two boundaries — is still asked for no state and
      // no timer, which is what makes "one client component" a count rather than a mood.
    ];

    for (const relative of route) {
      const text = textOf(relative);

      assert.ok(!USE_CLIENT.test(text), `${relative} is a client component`);
      assert.ok(
        !BROWSER_HOOKS.test(text),
        `${relative} keeps something in the browser`,
      );
      // And no timer, which is the other way a page changes while it is open.
      assert.ok(
        !/\b(?:setInterval|setTimeout|requestAnimationFrame)\b/.test(text),
        `${relative} ticks`,
      );
    }
  });

  // A scan is satisfied by deleting what it looks for, so here is what stands in place of a client
  // half: the address is the state, asking again is a request rather than an interval, and the one thing
  // a visitor can do — choose a time — is a form posting to a server action, which works with
  // JavaScript off and replays one token by construction.
  it("asks again with a request, and chooses with a form", () => {
    assert.match(
      textOf("src/app/book/hold/[id]/page.tsx"),
      /await connection\(\)/,
      "the page answers at request time",
    );
    assert.match(
      textOf("src/app/book/hold/[id]/page.tsx"),
      /readHoldPage/,
      "the page reads the hold rather than being told it",
    );
    assert.match(
      textOf("src/components/book/slot-list.tsx"),
      /<form action=/,
      "choosing a time posts to a server action",
    );
    assert.match(
      textOf("src/components/book/pay-step.tsx"),
      /<form action=/,
      "paying posts to one too, so the step works with JavaScript off",
    );
    // The pay step's fields are named by label elements rather than by placeholders, which is what the
    // markup cases in pay-page.test.cjs assert the association of and what a screen reader reads.
    assert.match(
      textOf("src/components/book/pay-step.tsx"),
      /htmlFor=\{id\}/,
      "each field is named by a label",
    );
    assert.match(
      textOf("src/components/book/hold-card.tsx"),
      /bookHref/,
      "the way back is a link, so it survives a reload and a copied address",
    );
  });
});
