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

  it("answers one slot going as not available, because the grid does not say why", async () => {
    // The day still has times in it, so all the grid can say is that this instant is not one of them.
    // Claiming somebody took it would be a guess: a slot is also missing when it is inside another
    // booking's buffer, or was never on offer at all. just_taken is reserved for the two answers that
    // know — a day with nothing left, and the constraint saying a row got there first.
    await addBooking({
      serviceId: observed.plain.id,
      startsAt: instantOf(DATE, "11:00"),
      endsAt: instantOf(DATE, "12:00"),
      status: "confirmed",
    });

    const location = await posted(
      formFor({ startsAt: instantOf(DATE, "11:00").toISOString() }),
    );

    assert.equal(noticeOf(location), "slot_not_offered");
    assert.equal((await counts()).bookings, 1);
  });

  it("answers the last slot of the day going as just_taken", async () => {
    // Nine offered hours, nine confirmed bookings: nothing left, so a missing start can only mean it
    // was taken.
    for (let hour = 9; hour <= 17; hour += 1) {
      const opens = `${String(hour).padStart(2, "0")}:00`;
      const closes = `${String(hour + 1).padStart(2, "0")}:00`;

      await addBooking({
        serviceId: observed.plain.id,
        startsAt: instantOf(DATE, opens),
        endsAt: instantOf(DATE, closes),
        status: "confirmed",
      });
    }

    const location = await posted(
      formFor({ startsAt: instantOf(DATE, "14:00").toISOString() }),
    );

    assert.equal(noticeOf(location), "just_taken");
    assert.equal(
      location,
      bookHref({
        service: observed.plain.id,
        date: DATE,
        notice: "just_taken",
      }),
    );
    assert.equal((await counts()).bookings, 9);
  });

  it("answers a token that has already held another time as hold_already_exists", async () => {
    const token = randomUUID();

    assert.match(
      await posted(formFor({ holdToken: token })),
      /^\/book\/hold\//,
    );

    const location = await posted(
      formFor({
        holdToken: token,
        startsAt: instantOf(DATE, "15:00").toISOString(),
      }),
    );

    assert.equal(noticeOf(location), "hold_already_exists");
    assert.equal((await counts()).bookings, 1);

    const [row] = await db.select().from(schema.bookings);

    assert.deepEqual(row.startsAt, instantOf(DATE, "09:00"));
  });

  it("uses every notice it has, and none it does not", async () => {
    // Six of the seven a link may carry are the six a *hold* refusal can be answered with, so no notice
    // is dead copy and no reason is left without a sentence. The seventh is the limiter's, which is not
    // a refusal of a hold at all — the time was never looked at — and is proved by its own cases in
    // `tests/rate-limit.test.cjs` rather than by one here.
    assert.equal(BOOK_NOTICES.length, 7);

    const reachable = new Set([
      noticeOf(
        await posted(
          formFor({ startsAt: instantOf(DATE, "08:30").toISOString() }),
        ),
      ),
      noticeOf(await posted(formFor({ serviceId: observed.retired.id }))),
      noticeOf(await posted(formFor({ serviceId: observed.unpriced.id }))),
      noticeOf(
        await posted(
          formFor({ serviceId: "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed" }),
        ),
      ),
    ]);

    assert.ok(reachable.has("slot_not_offered"));
    assert.ok(reachable.has("service_inactive"));
    assert.ok(reachable.has("price_unavailable"));
    assert.ok(reachable.has("unknown_service"));
    assert.ok(!reachable.has("too_many_attempts"));
    // just_taken and hold_already_exists are proved by their own cases above.

    // Every refusal the hold can give is a notice, and no notice is left unreachable by the two of them
    // together — which is the claim the case's name makes, stated as a set difference rather than as six
    // assertions that could each be forgotten.
    assert.deepEqual(
      BOOK_NOTICES.filter(
        (notice) => notice !== "too_many_attempts" && !reachable.has(notice),
      ).filter(
        (notice) => !["just_taken", "hold_already_exists"].includes(notice),
      ),
      [],
    );
  });
});

describe("a form this page could not have sent", () => {
  beforeEach(clearDay);

  it("answers a tampered instant that is not on the grid with a notice rather than a fault", async () => {
    // Still an instant, so it passes the schema and is refused by the grid: the case the page cannot
    // produce but a hand-built POST can, and the one that must not become an error page.
    const { result, warnings } = await warned(() =>
      posted(formFor({ startsAt: "2027-06-15T09:07:00.000Z" })),
    );

    assert.equal(noticeOf(result), "slot_not_offered");
    assert.equal((await counts()).bookings, 0);
    assert.deepEqual(warnings, []);
  });

  it("answers text that is not an instant at all by sending the visitor to the picker", async () => {
    for (const startsAt of [
      "09:00",
      "2027-06-15",
      "yesterday",
      "",
      "2027-06-15T09:00:00",
    ]) {
      const { result, warnings } = await warned(() =>
        posted(formFor({ startsAt })),
      );

      assert.equal(result, bookHref({}), startsAt);
      assert.equal(warnings.length, 1, startsAt);
      assert.match(warnings[0], /not one this page could have sent/);
    }

    assert.equal((await counts()).bookings, 0);
  });

  it("answers a missing field, an empty one and a token that is not a token the same way", async () => {
    const missing = new FormData();

    missing.set("serviceId", observed.plain.id);
    missing.set("startsAt", instantOf(DATE, "09:00").toISOString());

    const forms = [
      missing,
      formFor({ holdToken: "" }),
      // Derived from the slot rather than issued with the form, which is the guess a token must not
      // allow: two visitors looking at the same time would present the same one.
      formFor({ holdToken: `${DATE}T09:00` }),
      formFor({ date: "banana" }),
      formFor({ serviceId: "haircut" }),
    ];

    for (const form of forms) {
      const { result, warnings } = await warned(() => posted(form));

      assert.equal(result, bookHref({}));
      assert.equal(warnings.length, 1);
    }

    assert.equal((await counts()).bookings, 0);
  });

  it("answers a service whose stored row cannot produce a grid, and reports the row", async () => {
    // The picker names such a service instead of linking to it, so only a hand-built form reaches
    // this. readSlots throws on the row, and an error page would be a fault the visitor caused.
    const { result, warnings } = await warned(() =>
      posted(formFor({ serviceId: observed.offGrid.id })),
    );

    assert.equal(noticeOf(result), "unknown_service");
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /cannot be offered/);
    assert.ok(
      warnings[0].includes(observed.offGrid.id),
      "the report does not name the row",
    );
    assert.equal((await counts()).bookings, 0);
  });

  it("answers a business that cannot offer anything by sending the visitor to the picker", async () => {
    await db.delete(schema.businessSettings);

    try {
      const { result, warnings } = await warned(() => posted(formFor()));

      assert.equal(result, bookHref({}));
      assert.equal(warnings.length, 1);
      assert.match(warnings[0], /the business cannot offer any/);
      assert.equal((await counts()).bookings, 0);
    } finally {
      await seedBusiness(TIMEZONE, INTERVAL);
    }
  });

  it("answers a catalogue too wide to lock with a sentence that is still true, and names the reason", async () => {
    // The seventh reason has no notice, because no visitor can act on a buffer. It wears the sentence
    // slot_not_offered already has — true, since the time they asked for is not one they can have —
    // and the log is where the real reason goes.
    const absurd = await addService({
      name: "Overnight",
      durationMinutes: 60,
      bufferMinutes: 525600,
    });

    try {
      const { result, warnings } = await warned(() => posted(formFor()));

      assert.equal(noticeOf(result), "slot_not_offered");
      assert.equal(warnings.length, 1);
      assert.match(warnings[0], /too wide to lock/);
      assert.match(warnings[0], /buffer/);
      assert.equal((await counts()).bookings, 0);
    } finally {
      await db.delete(schema.services).where(eq(schema.services.id, absurd.id));
    }

    // And with the row gone the same form holds, so the refusal was the catalogue's and not the slot's.
    assert.match(await posted(formFor()), /^\/book\/hold\//);
  });
});

describe("what the action is not", () => {
  beforeEach(clearDay);

  it("writes nothing when it refuses, and one row when it holds", async () => {
    const before = await counts();

    await posted(formFor({ startsAt: instantOf(DATE, "08:30").toISOString() }));

    assert.deepEqual(await counts(), before);

    await posted(formFor());

    assert.equal((await counts()).bookings, before.bookings + 1);
  });

  it("takes no account of who is asking", async () => {
    // The action asks for no session and the hold writes no customer, which is the whole reason a
    // hold's identifier has to be unguessable: it is the only thing standing between two visitors.
    const location = await posted(formFor());
    const [row] = await db
      .select()
      .from(schema.bookings)
      .where(eq(schema.bookings.id, location.slice("/book/hold/".length)));

    assert.equal(row.customerName, null);
    assert.equal(row.customerEmail, null);
    assert.equal(row.customerPhone, null);
  });
});
