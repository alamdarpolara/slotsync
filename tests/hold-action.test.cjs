"use strict";

// The public hold action, against a real database: what a posted form is turned into, and where the
// visitor is sent for every answer the hold can give. Nothing here renders anything — the markup the
// forms arrive in is proved over HTTP — but every redirect is Next's own control-flow error, caught and
// read, so the location is asserted rather than assumed.

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { after, before, beforeEach, describe, it } = require("node:test");
const { eq } = require("drizzle-orm");

// First of the two ordering constraints in this file, and load-bearing rather than tidy: this module
// installs the AsyncLocalStorage global that Next's server modules read when they are *loaded*, so the
// harness below — which reaches the database and therefore pulls those modules in — has to come after
// it. Requiring it the other way round leaves a stub behind and every scope throws an invariant instead
// of running an action.
const { inActionScope } = require("./support/request-scope.cjs");

const {
  addBooking,
  addService,
  close,
  counts,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
  time,
} = require("./support/harness.cjs");

const { hold } = require("@/app/book/actions/hold");
const { bookHref, BOOK_NOTICES, holdHref } = require("@/lib/links");

const TIMEZONE = "America/New_York";
const INTERVAL = 30;
const DATE = "2027-06-15";
const OTHER_DATE = "2027-06-16";

// Derived from the calendar rather than hardcoded, so the fixture follows the date.
const WEEKDAY = new Date(`${DATE}T12:00:00Z`).getUTCDay();
const OTHER_WEEKDAY = new Date(`${OTHER_DATE}T12:00:00Z`).getUTCDay();

const observed = {};

const instantOf = (date, wallClock) =>
  time.localToUtc(TIMEZONE, date, wallClock).instant;

async function clearDay() {
  await db.delete(schema.bookings);
  await db.delete(schema.dateExceptions);
  await db.delete(schema.weeklyHours);
  await db.insert(schema.weeklyHours).values([
    { weekday: WEEKDAY, opens: "09:00", closes: "18:00" },
    { weekday: OTHER_WEEKDAY, opens: "09:00", closes: "18:00" },
  ]);
}

// A form as the slot list renders one: four text fields, and nothing else.
function formFor(over = {}) {
  const form = new FormData();

  form.set("serviceId", over.serviceId ?? observed.plain.id);
  form.set("holdToken", over.holdToken ?? randomUUID());
  form.set("date", over.date ?? DATE);
  form.set("startsAt", over.startsAt ?? instantOf(DATE, "09:00").toISOString());

  return form;
}

// Where the visitor is sent. The action returns nothing on any path, so a return is a failure; what
// arrives instead is the genuine Next control-flow error, whose digest carries the location.
//
// Run inside a request scope rather than called directly, which is the one change the rate limit forced
// on this file: the action reads the request's headers to work out which bucket to count against, and
// `headers()` outside a request throws an invariant rather than answering. An action that calls
// `cookies()` cannot be tested by calling it directly, and one that calls `headers()` has joined that
// list — so every case below runs in the scope `tests/support/request-scope.cjs` builds, which is the
// scope the pay action's suite already used. `requestHeaders` is what a case supplies to arrive as one
// address rather than another.
async function posted(form, { requestHeaders } = {}) {
  const { result: error } = await inActionScope(
    { path: "/book", requestHeaders },
    () =>
      hold(form).then(
        () => null,
        (thrown) => thrown,
      ),
  );

  assert.ok(error !== null, "the action returned instead of redirecting");

  const digest = String(error.digest);

  assert.match(digest, /^NEXT_REDIRECT;/, digest);

  return digest.split(";")[2];
}

// The notice a redirect is carrying, or null when it has none.
function noticeOf(location) {
  return new URL(location, "http://x").searchParams.get("notice");
}

// Warnings the action reports, collected rather than printed: a reason no notice names has to turn up
// somewhere, and the log is that somewhere.
async function warned(run) {
  const warnings = [];
  const original = console.warn;

  console.warn = (...parts) => warnings.push(parts.join(" "));

  try {
    return { result: await run(), warnings };
  } finally {
    console.warn = original;
  }
}

before(async () => {
  await emptyEveryTable();
  await seedBusiness(TIMEZONE, INTERVAL);

  observed.plain = await addService({ name: "Haircut", durationMinutes: 60 });
  observed.buffered = await addService({
    name: "Deep clean",
    durationMinutes: 60,
    bufferMinutes: 120,
  });
  observed.retired = await addService({
    name: "Retired",
    durationMinutes: 60,
    active: false,
  });
  observed.unpriced = await addService({
    name: "Unpriced",
    durationMinutes: 60,
    currency: "XXX",
  });
  // Storable, because the column check only asks for a positive duration, and unbookable, because 45
  // is not a whole number of 30-minute slots.
  observed.offGrid = await addService({ name: "Odd", durationMinutes: 45 });

  await clearDay();
});

after(async () => {
  await emptyEveryTable();
  await close();
});

describe("a form that holds a time", () => {
  beforeEach(clearDay);

  it("sends the visitor to the hold it made, and the hold is the row it names", async () => {
    const token = randomUUID();
    const location = await posted(formFor({ holdToken: token }));

    assert.match(location, /^\/book\/hold\//);
    assert.equal(location, holdHref(location.slice("/book/hold/".length)));

    const [row] = await db.select().from(schema.bookings);

    assert.equal((await counts()).bookings, 1);
    assert.equal(location, holdHref(row.id));
    assert.equal(row.status, "pending");
    assert.equal(row.holdToken, token);
    assert.equal(row.serviceId, observed.plain.id);
    assert.deepEqual(row.startsAt, instantOf(DATE, "09:00"));
    assert.deepEqual(row.endsAt, instantOf(DATE, "10:00"));
    assert.equal(row.customerName, null);
  });

  it("posts back the instant the grid produced, not one the visitor could invent", async () => {
    // The form carries text; the hold compares instants. A text that is an instant but is not on the
    // grid is refused below, and one that is not an instant at all never reaches the hold.
    const location = await posted(
      formFor({ startsAt: instantOf(DATE, "14:30").toISOString() }),
    );

    const [row] = await db.select().from(schema.bookings);

    assert.equal(location, holdHref(row.id));
    assert.deepEqual(row.startsAt, instantOf(DATE, "14:30"));
    assert.deepEqual(row.endsAt, instantOf(DATE, "15:30"));
  });

  it("answers a second post of the same form with the same hold", async () => {
    const token = randomUUID();
    const first = await posted(formFor({ holdToken: token }));
    const second = await posted(formFor({ holdToken: token }));

    assert.equal(second, first);
    assert.equal((await counts()).bookings, 1);
  });
});

describe("a form that is refused", () => {
  beforeEach(clearDay);

  it("sends the visitor back to the day they were looking at, with the reason in the link", async () => {
    // A day that is not today, so the date the redirect carries can only have come from the form: a
    // refusal that lost it would send the visitor somewhere else entirely.
    const location = await posted(
      formFor({
        startsAt: instantOf(OTHER_DATE, "08:30").toISOString(),
        date: OTHER_DATE,
      }),
    );

    assert.equal(
      location,
      bookHref({
        service: observed.plain.id,
        date: OTHER_DATE,
        notice: "slot_not_offered",
      }),
    );
    assert.equal((await counts()).bookings, 0);
  });

  it("answers every refusal with the notice that names it", async () => {
    const cases = [
      // Not on the grid at all.
      [
        "slot_not_offered",
        formFor({ startsAt: instantOf(DATE, "09:07").toISOString() }),
      ],
      // On the grid, before the window opens.
      [
        "slot_not_offered",
        formFor({ startsAt: instantOf(DATE, "08:30").toISOString() }),
      ],
      [
        "unknown_service",
        formFor({ serviceId: "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed" }),
      ],
      ["service_inactive", formFor({ serviceId: observed.retired.id })],
      ["price_unavailable", formFor({ serviceId: observed.unpriced.id })],
    ];

    for (const [notice, form] of cases) {
      const location = await posted(form);

      assert.equal(noticeOf(location), notice, location);
      assert.equal(
        location,
        bookHref({
          service: form.get("serviceId"),
          date: DATE,
          notice,
        }),
      );
    }

    assert.equal((await counts()).bookings, 0);
  });

