"use strict";

// Letting a hold go: the statement that frees a time, the answer a release gives when there is nothing
// left to free, and the day that has to offer the time again.
//
// The first half is the write against the live database — one statement, on the boundary the sweep uses,
// so whether a sweep has run stays as invisible from here as it is from the hold page. The second half is
// the read that follows it, because a release is worth exactly what the next visitor sees: the proof is
// not the redirect and not the row, it is the day offering the time again on the very next read. The last
// is the public action, every path of which ends in a redirect because its caller is a plain HTML form.

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { after, before, beforeEach, describe, it } = require("node:test");
const { eq } = require("drizzle-orm");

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
const {
  countedStatements,
  textsOf,
} = require("./support/count-statements.cjs");
const { countedClockReads } = require("./support/count-clock-reads.cjs");
const { ROOT, readSource } = require("./support/sources.cjs");

const { release } = require("@/app/book/actions/release");
const {
  cancelLiveHold,
  expireStaleHolds,
  getBookingStatus,
} = require("@/db/queries/bookings");
const { shiftByMinutes } = require("@/lib/ranges");
const { bookHref, holdHref } = require("@/lib/links");
const { readBookingPage } = require("@/services/booking");
const { holdSlot, releaseHold } = require("@/services/hold");
const { readBookQuery } = require("@/validation/book");

const TIMEZONE = "America/New_York";
const INTERVAL = 30;
const DATE = "2027-06-15";
const OTHER_DATE = "2027-06-16";
// The same pin the hold page's suite uses: 19:00 on the last day of 2026 where the business is, and the
// first of January in UTC. Six months before the day being asked about, so every slot on it is ahead of
// the instant the grid is read at.
const NOW = new Date("2027-01-01T00:00:00.000Z");
const NEVER_EXISTED = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";

// Derived from the calendar rather than hardcoded, so the fixture follows the date.
const WEEKDAY = new Date(`${DATE}T12:00:00Z`).getUTCDay();
const OTHER_WEEKDAY = new Date(`${OTHER_DATE}T12:00:00Z`).getUTCDay();

const observed = {};

const instantOf = (date, wallClock) =>
  time.localToUtc(TIMEZONE, date, wallClock).instant;
const at = (wallClock) => instantOf(DATE, wallClock);

// The action reads the real clock, because a server action has no caller to pin one for it. Its rows
// therefore have to be live against now rather than against NOW.
const fromNow = (minutes) => new Date(Date.now() + minutes * 60_000);

async function clearDay() {
  await db.delete(schema.bookings);
  await db.delete(schema.dateExceptions);
  await db.delete(schema.weeklyHours);
  await db.insert(schema.weeklyHours).values([
    { weekday: WEEKDAY, opens: "09:00", closes: "18:00" },
    { weekday: OTHER_WEEKDAY, opens: "09:00", closes: "18:00" },
  ]);
}

// A pending row, which is the only kind that carries an expiry: bookings_hold_invariant ties the two,
// and addBooking writes the column from the status so a case cannot store a row the database refuses.
function liveHold(serviceId, expiresAt, startsAt, endsAt) {
  return addBooking({
    serviceId,
    startsAt,
    endsAt,
    status: "pending",
    holdExpiresAt: expiresAt,
  });
}

const oneRow = async (id) => {
  const [row] = await db
    .select()
    .from(schema.bookings)
    .where(eq(schema.bookings.id, id));

  return row;
};

// The day as /book reads it: the same call the page makes, with the same pinned instant, reduced to the
// instants it offers. A held time is not offered at all — the grid hides it rather than labelling it — so
// presence in this list is the whole of "the time is back".
async function offeredOn(date = DATE) {
  const page = await readBookingPage(
    readBookQuery({ service: observed.plain.id, date }),
    { now: NOW, onDegraded: () => {} },
  );

  assert.equal(
    page.state,
    "slots",
    "the fixture day has to be one with times on it",
  );

  return page.slots.map((slot) => slot.startsAt.toISOString());
}

const offered = (list, wallClock) => list.includes(at(wallClock).toISOString());

// Where the visitor is sent. The action returns nothing on any path, so a return is a failure; what
// arrives instead is Next's own control-flow error, whose digest carries the location.
async function posted(form) {
  const error = await release(form).then(
    () => null,
    (thrown) => thrown,
  );

  assert.ok(error !== null, "the action returned instead of redirecting");

  const digest = String(error.digest);

  assert.match(digest, /^NEXT_REDIRECT;/, digest);

  return digest.split(";")[2];
}

// The form the hold card renders: the identifier, and the service and date the card was given to send
// the visitor back to.
function formFor(holdId, over = {}) {
  const form = new FormData();

  form.set("holdId", over.holdId ?? holdId);
  form.set("serviceId", over.serviceId ?? observed.plain.id);
  form.set("date", over.date ?? DATE);

  return form;
}

// Warnings the action reports, collected rather than printed: a refused form has to turn up somewhere,
// and the log is that somewhere.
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

  observed.plain = await addService({
    name: "Haircut",
    durationMinutes: 60,
    price: 120000,
  });

  await clearDay();
});

after(async () => {
  await emptyEveryTable();
  await close();
});

describe("the statement that lets a hold go", () => {
  beforeEach(clearDay);

  // One statement, and the two columns the invariant ties together move in it: a status with no expiry
  // beside it is a row the database refuses, so clearing one without the other is not a slower way to
  // write this, it is a way that cannot be written at all.
  it("cancels a live hold and clears its expiry in the same statement", async () => {
    const row = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, 5),
      at("10:00"),
      at("11:00"),
    );

    const counted = await countedStatements(() => cancelLiveHold(row.id, NOW));

    assert.equal(counted.result, 1, "one row was cancelled");
    assert.equal(
      counted.statements.length,
      1,
      textsOf(counted.statements).join("\n"),
    );
    assert.match(counted.statements[0].text, /^update /i);

    const after = await oneRow(row.id);

    assert.equal(after.status, "cancelled");
    assert.equal(after.holdExpiresAt, null);
    // And the row says when it changed, which is what an owner reading a cancelled row has to go on.
    assert.ok(after.updatedAt > after.createdAt, "updated_at did not move");
  });

  // The reason the WHERE carries the expiry and not only the status: a row whose minutes have gone by is
  // still pending until something sweeps it, and cancelling it would be an answer that depends on
  // whether a read of the day happened to run first.
  it("leaves a hold whose minutes have gone by exactly as it was", async () => {
    const row = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, -5),
      at("10:00"),
      at("11:00"),
    );

    assert.equal(await cancelLiveHold(row.id, NOW), 0);

    const after = await oneRow(row.id);

    assert.equal(after.status, "pending");
    assert.deepEqual(after.holdExpiresAt, shiftByMinutes(NOW, -5));
  });

  // The boundary is the sweep's, and this is where the two are compared rather than where either is
  // written: at the expiry itself the sweep wins, so the release agrees with it instead of racing it.
  it("shares its boundary with the sweep, at the expiry rather than after it", async () => {
    const atTheBoundary = await liveHold(
      observed.plain.id,
      NOW,
      at("10:00"),
      at("11:00"),
    );
    const justAfter = await liveHold(
      observed.plain.id,
      new Date(NOW.getTime() + 1),
      at("14:00"),
      at("15:00"),
    );

    assert.equal(await cancelLiveHold(atTheBoundary.id, NOW), 0);
    assert.equal(await cancelLiveHold(justAfter.id, NOW), 1);

    // And the sweep, run at the same instant, takes the one row the release declined — the two halves
    // of one boundary, neither derived from the other.
    assert.equal(await expireStaleHolds(NOW), 1);
    assert.equal((await oneRow(atTheBoundary.id)).status, "expired");
    assert.equal((await oneRow(justAfter.id)).status, "cancelled");
  });

  it("cancels nothing for an identifier nobody ever held", async () => {
    await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, 5),
      at("10:00"),
      at("11:00"),
    );

    assert.equal(await cancelLiveHold(NEVER_EXISTED, NOW), 0);
    assert.equal(
      (await counts()).bookings,
      1,
      "the row that does exist was left alone",
    );
  });
});

describe("the answer a release gives", () => {
  beforeEach(clearDay);

  const released = (input, options = {}) =>
    releaseHold(input, { now: NOW, ...options });

  it("releases a hold that is still running", async () => {
    const row = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, 5),
      at("10:00"),
      at("11:00"),
    );

    assert.deepEqual(await released({ holdId: row.id }), {
      status: "released",
      holdId: row.id,
    });

    const after = await oneRow(row.id);

    assert.equal(after.status, "cancelled");
    assert.equal(after.holdExpiresAt, null);
  });

  // "That hold has ended" and "that hold was let go" are different sentences, and the hold page has one
  // for each, so a release that changed nothing owes the visitor the reason rather than a shrug.
  it("answers a hold that ran out of minutes as ended, and does not cancel it", async () => {
    const row = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, -5),
      at("10:00"),
      at("11:00"),
    );

    assert.deepEqual(await released({ holdId: row.id }), {
      status: "already_ended",
      state: "lapsed",
    });

    const after = await oneRow(row.id);

    assert.equal(after.status, "pending", "the row was not rewritten");
    assert.deepEqual(after.holdExpiresAt, shiftByMinutes(NOW, -5));
  });

  // Which of the two rows a visitor's click lands on depends on whether anything read the day in
  // between, which is an implementation detail rather than a different fact about their hold.
  it("cannot tell whether the sweep has been past", async () => {
    const unswept = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, -5),
      at("10:00"),
      at("11:00"),
    );
    const swept = await addBooking({
      serviceId: observed.plain.id,
      startsAt: at("14:00"),
      endsAt: at("15:00"),
      status: "expired",
    });

    assert.deepEqual(
      await released({ holdId: unswept.id }),
      await released({ holdId: swept.id }),
    );
  });

  it("answers an identifier nobody ever held as unknown", async () => {
    assert.deepEqual(await released({ holdId: NEVER_EXISTED }), {
      status: "unknown",
    });
    assert.equal((await counts()).bookings, 0);
  });

  // The one status this feature cannot write, answered rather than folded in: cancelling a booking would
  // be the destructive thing a release could do, and "your hold has ended" would be a lie about a time
  // somebody has.
  it("answers a booking as booked, and leaves it a booking", async () => {
    const row = await addBooking({
      serviceId: observed.plain.id,
      startsAt: at("10:00"),
      endsAt: at("11:00"),
      status: "confirmed",
    });

    assert.deepEqual(await released({ holdId: row.id }), {
      status: "already_ended",
      state: "booked",
    });

    const after = await oneRow(row.id);

    assert.equal(after.status, "confirmed");
    assert.equal(
      after.customerEmail,
      "customer@example.com",
      "the row was not touched",
    );
  });

  // Every status the column can hold, and the answer each one gets. Written out rather than looped over
  // a list of expectations, so a fifth status arrives as a case that fails instead of as a silent gap.
  it("has an answer for every status the column can hold", async () => {
    const window = { startsAt: at("10:00"), endsAt: at("11:00") };

    const pending = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, 5),
      window.startsAt,
      window.endsAt,
    );
    const ended = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, -5),
      at("14:00"),
      at("15:00"),
    );
    const swept = await addBooking({
      serviceId: observed.plain.id,
      startsAt: at("16:00"),
      endsAt: at("17:00"),
      status: "expired",
    });
    const letGo = await addBooking({
      serviceId: observed.plain.id,
      startsAt: instantOf(OTHER_DATE, "10:00"),
      endsAt: instantOf(OTHER_DATE, "11:00"),
      status: "cancelled",
    });
    const booked = await addBooking({
      serviceId: observed.plain.id,
      startsAt: instantOf(OTHER_DATE, "14:00"),
      endsAt: instantOf(OTHER_DATE, "15:00"),
      status: "confirmed",
    });

    assert.deepEqual(
      [
        (await released({ holdId: pending.id })).status,
        (await released({ holdId: ended.id })).state,
        (await released({ holdId: swept.id })).state,
        (await released({ holdId: letGo.id })).state,
        (await released({ holdId: booked.id })).state,
        (await released({ holdId: NEVER_EXISTED })).status,
      ],
      ["released", "lapsed", "lapsed", "released", "booked", "unknown"],
    );
  });

  // One statement for the thing a release is for, and one more only when it has to say why it did
  // nothing. The cancel is read after rather than before, so the common case — a visitor letting go of
  // the hold they are looking at — never reads a row it is about to change.
  it("spends one statement on a hold it releases, and two on one it cannot", async () => {
    const live = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, 5),
      at("10:00"),
      at("11:00"),
    );
    const ended = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, -5),
      at("14:00"),
      at("15:00"),
    );

    const freeing = await countedStatements(() =>
      released({ holdId: live.id }),
    );
    const explaining = await countedStatements(() =>
      released({ holdId: ended.id }),
    );
    const unknown = await countedStatements(() =>
      released({ holdId: NEVER_EXISTED }),
    );

    assert.deepEqual(
      textsOf(freeing.statements).map((text) => text.slice(0, 6)),
      ["update"],
    );
    assert.deepEqual(
      textsOf(explaining.statements).map((text) => text.slice(0, 6)),
      ["update", "select"],
    );
    assert.deepEqual(
      textsOf(unknown.statements).map((text) => text.slice(0, 6)),
      ["update", "select"],
    );

    // Nothing else runs: no settings row, no service row, no sweep and no lock, because a release
    // renders nothing and contends for nothing.
    assert.equal(explaining.statements.length, 2);
    assert.equal(unknown.statements.length, 2);
  });

  // A pinned instant decides the answer, and the one clock read that still happens is not part of the
  // decision: it is the schema's $onUpdate filling updated_at while the statement is built. The row is
  // arranged so the two clocks disagree about it — five minutes before the pinned instant, five weeks
  // after the real one — which makes "the pin decided" an observation rather than a claim.
  it("decides from the caller's instant, and reads the clock only to date the row", async () => {
    const row = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, -5),
      at("10:00"),
      at("11:00"),
    );

    assert.ok(
      row.holdExpiresAt > new Date(),
      "the fixture has to be live against the real clock, or the pin proves nothing",
    );

    const pinned = await countedClockReads(() => released({ holdId: row.id }));

    assert.equal(pinned.result.status, "already_ended");
    assert.equal(
      (await oneRow(row.id)).status,
      "pending",
      "the pin refused it",
    );
    assert.equal(pinned.reads, 1);

    // And that read is the statement's own timestamp rather than the release asking what time it is:
    // the select that explains a refusal reads no clock at all.
    const explained = await countedClockReads(() => getBookingStatus(row.id));

    assert.equal(explained.reads, 0);
    assert.equal(explained.result, "pending");

    // Unpinned, the same row is live: the real clock is five weeks short of its expiry, so the release
    // takes it. Two reads now — the decision's and the row's.
    const unpinned = await countedClockReads(() =>
      releaseHold({ holdId: row.id }),
    );

    assert.equal(unpinned.reads, 2);
    assert.equal(unpinned.result.status, "released");
    assert.equal((await oneRow(row.id)).status, "cancelled");
  });
});

describe("the day after a release", () => {
  beforeEach(clearDay);

  // The proof a release owes. Not the redirect, not the row and not the count: the same read the page
  // makes, run again, offering the time it was hiding.
  it("offers the freed time on the very next read of the day", async () => {
    assert.ok(
      offered(await offeredOn(), "10:00"),
      "the fixture starts with the time free",
    );

    const row = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, 5),
      at("10:00"),
      at("11:00"),
    );

    assert.ok(
      !offered(await offeredOn(), "10:00"),
      "a held time is not offered",
    );

    const outcome = await releaseHold({ holdId: row.id }, { now: NOW });

    assert.equal(outcome.status, "released");

    const afterRelease = await offeredOn();

    assert.ok(offered(afterRelease, "10:00"), "the time came back");
    // And only that time moved: the rest of the day is the same list it was.
    assert.equal(afterRelease.length, 17, afterRelease.join(", "));
  });

  // The other way a time comes back, so the case above is not read as the only one. It needs no click
  // and no separate sweep either: reading the day expires lapsed holds inside its own transaction before
  // it works out what is free, so the read that discovers a hold has ended is the read that offers the
  // time again. Which is also why a release cannot be made to look like the reason a time came back.
  it("offers a time back when its minutes are up, with no release involved", async () => {
    const row = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, -5),
      at("10:00"),
      at("11:00"),
    );

    assert.ok(
      offered(await offeredOn(), "10:00"),
      "the time came back on the read that swept it",
    );

    const after = await oneRow(row.id);

    assert.equal(after.status, "expired", "and the row says why");
    assert.equal(after.holdExpiresAt, null);

    // Nobody released anything, and a release of the swept row would say so rather than claim the row.
    assert.deepEqual(await releaseHold({ holdId: row.id }, { now: NOW }), {
      status: "already_ended",
      state: "lapsed",
    });
  });

  // What freeing a time is for. The exclusion constraint runs over pending and confirmed rows only, so a
  // cancelled one has to stop blocking — asserted by taking the slot again through the shipped path
  // rather than by inserting a row behind it, because a hold that succeeds is the fact a visitor cares
  // about and a raw insert would only prove the constraint's own WHERE.
  it("lets somebody else hold the same time afterwards", async () => {
    const first = await liveHold(
      observed.plain.id,
      shiftByMinutes(NOW, 5),
      at("10:00"),
      at("11:00"),
    );

    const refused = await holdSlot(
      {
        serviceId: observed.plain.id,
        startsAt: at("10:00"),
        holdToken: randomUUID(),
      },
      { now: NOW, onInconsistency: () => {} },
    );

    // Not just_taken: the grid hides a time that is being held, so a second hold of it is refused as a
    // time this day does not offer. just_taken is the race answer, for a form rendered before the first
    // hold landed — which is Prompt 17's case rather than this one.
    assert.equal(refused.status, "refused", "the time was held");
    assert.equal(refused.reason, "slot_not_offered");

    assert.equal(
      (await releaseHold({ holdId: first.id }, { now: NOW })).status,
      "released",
    );

    const second = await holdSlot(
      {
        serviceId: observed.plain.id,
        startsAt: at("10:00"),
        holdToken: randomUUID(),
      },
      { now: NOW, onInconsistency: () => {} },
    );

    assert.equal(second.status, "held");
    assert.notEqual(
      second.hold.id,
      first.id,
      "a new row, not the old one revived",
    );
    assert.equal((await counts()).bookings, 2);

    // Two rows on one window is exactly what the constraint allows: one cancelled, one pending.
    const [letGo, held] = await db
      .select({ status: schema.bookings.status })
      .from(schema.bookings)
      .orderBy(schema.bookings.createdAt);

    assert.equal(letGo.status, "cancelled");
    assert.equal(held.status, "pending");
  });

  // The token makes one submit one hold, and a release ends that hold rather than the token's meaning:
  // a visitor who lets go and then chooses the same time again is making a new choice, so the same
  // token has to be able to hold the slot a second time. The unique index is partial over pending rows
  // only, which is what allows it, and the cancelled row keeps the token it was held with so the two
  // rows can be told apart afterwards.
  it("lets the same token hold the time again, as a new hold", async () => {
    const token = randomUUID();
    const hold = (startsAt) =>
      holdSlot(
        { serviceId: observed.plain.id, startsAt, holdToken: token },
        { now: NOW, onInconsistency: () => {} },
      );

    const first = await hold(at("10:00"));

    assert.equal(first.status, "held");

    // Posted twice, one hold: the token doing the job it exists for.
    assert.equal((await hold(at("10:00"))).hold.id, first.hold.id);

    assert.equal(
      (await releaseHold({ holdId: first.hold.id }, { now: NOW })).status,
      "released",
    );

    const second = await hold(at("10:00"));

    assert.equal(
      second.status,
      "held",
      "the time was free again, so the token could take it",
    );
    assert.notEqual(second.hold.id, first.hold.id);
    assert.equal((await counts()).bookings, 2);

    const [letGo, heldAgain] = await db
      .select({
        status: schema.bookings.status,
        holdToken: schema.bookings.holdToken,
      })
      .from(schema.bookings)
      .orderBy(schema.bookings.createdAt);

    assert.equal(letGo.status, "cancelled");
    assert.equal(heldAgain.status, "pending");
    assert.equal(
      letGo.holdToken,
      token,
      "the released row kept the token it was held with",
    );
    assert.equal(heldAgain.holdToken, token);
  });
});

describe("the form that lets a hold go", () => {
  beforeEach(clearDay);

  it("sends the visitor back to the day the hold was on", async () => {
    const row = await liveHold(
      observed.plain.id,
      fromNow(5),
      at("10:00"),
      at("11:00"),
    );

    const location = await posted(formFor(row.id));

    assert.equal(
      location,
      bookHref({ service: observed.plain.id, date: DATE }),
    );
    assert.equal((await oneRow(row.id)).status, "cancelled");
  });

  // The day is where a visitor who let go of a time looks for it, but it is not the proof of anything:
  // the redirect carries the service and the date the form carried, and the release is decided by the
  // identifier alone. Pinned so the two cannot be confused for one another.
  it("releases the hold the identifier names, whichever day the form asks to be sent to", async () => {
    const row = await liveHold(
      observed.plain.id,
      fromNow(5),
      at("10:00"),
      at("11:00"),
    );

    const location = await posted(formFor(row.id, { date: OTHER_DATE }));

    assert.equal(
      location,
      bookHref({ service: observed.plain.id, date: OTHER_DATE }),
    );
    assert.equal((await oneRow(row.id)).status, "cancelled");
  });

  // Both are answered by the page that describes the hold, because that is the only place with a
  // sentence for them: the day would show a free time and leave the visitor guessing whether their click
  // did anything.
  it("sends a visitor to the hold's own page when there was nothing left to release", async () => {
    // Ended against the real clock rather than the pinned one: a server action has no caller to pin an
    // instant for it, so this is the row a visitor clicking twice actually arrives with.
    const ended = await liveHold(
      observed.plain.id,
      fromNow(-5),
      at("10:00"),
      at("11:00"),
    );

    assert.equal(await posted(formFor(ended.id)), holdHref(ended.id));
    assert.equal(
      (await oneRow(ended.id)).status,
      "pending",
      "the row was not rewritten",
    );

    assert.equal(await posted(formFor(NEVER_EXISTED)), holdHref(NEVER_EXISTED));
    assert.equal(
      (await counts()).bookings,
      1,
      "nothing was written for an identifier nobody held",
    );
  });

  // The second click of a double click, and the reload afterwards: one release happened, the row says
  // when, and the visitor is told the hold is gone rather than being sent back to a day that looks as
  // though nothing was done.
  it("posts the same release twice and answers the second honestly", async () => {
    const row = await liveHold(
      observed.plain.id,
      fromNow(5),
      at("10:00"),
      at("11:00"),
    );

    assert.equal(
      await posted(formFor(row.id)),
      bookHref({ service: observed.plain.id, date: DATE }),
    );

    const once = await oneRow(row.id);

    assert.equal(once.status, "cancelled");

    assert.equal(await posted(formFor(row.id)), holdHref(row.id));

    const twice = await oneRow(row.id);

    assert.deepEqual(
      twice.updatedAt,
      once.updatedAt,
      "the second post changed nothing",
    );
    assert.equal((await counts()).bookings, 1);
  });

  // Nothing in the form can be trusted, so a form that is not one this page could have sent has no day
  // to go back to. The picker is the honest answer, the refusal is reported, and nothing is spent on it.
  it("refuses a form this page could not have sent, and spends nothing on it", async () => {
    const row = await liveHold(
      observed.plain.id,
      fromNow(5),
      at("10:00"),
      at("11:00"),
    );
    const before = await oneRow(row.id);

    for (const over of [
      { holdId: "not-a-hold" },
      { serviceId: "haircut" },
      { date: "2027-02-30" },
      { date: "" },
    ]) {
      const counted = await countedStatements(async () =>
        warned(() => posted(formFor(row.id, over))),
      );

      assert.equal(
        counted.result.result,
        bookHref({}),
        `${JSON.stringify(over)} was not sent back to the picker`,
      );
      assert.equal(
        counted.statements.length,
        0,
        textsOf(counted.statements).join("\n"),
      );
      assert.equal(counted.result.warnings.length, 1, JSON.stringify(over));
      assert.match(
        counted.result.warnings[0],
        /not one this page could have sent/,
      );
    }

    const after = await oneRow(row.id);

    assert.equal(after.status, "pending", "the hold survived every refusal");
    assert.deepEqual(after.holdExpiresAt, before.holdExpiresAt);
    assert.deepEqual(
      after.updatedAt,
      before.updatedAt,
      "and was never written",
    );
  });
});

// The markup itself is proved over HTTP, where a rendered page can be counted; what is proved here is
// the structure that decides what gets rendered at all, because a control that only appears with
// JavaScript on would be a control most visitors do not have.
describe("the control the card carries", () => {
  const textOf = (relative) => readSource(path.join(ROOT, relative));

  const card = () => textOf("src/components/book/hold-card.tsx");
  const page = () => textOf("src/app/book/hold/[id]/page.tsx");

  it("is a form posting to a server action, so it works with JavaScript off", () => {
    assert.match(card(), /<form action=\{action\}>/);
    assert.match(
      page(),
      /action=\{release\}/,
      "the route says which action its card posts to",
    );

    // Three fields, and each one is a value the page was given rather than one it invented: the
    // identifier from the address, the service and the date from the hold it rendered.
    for (const name of ["holdId", "serviceId", "date"]) {
      assert.match(
        card(),
        new RegExp(`<input type="hidden" name="${name}" value=\\{`),
        `${name} is not posted back`,
      );
    }

    assert.match(
      page(),
      /holdId=\{read\.id\}/,
      "the identifier comes from the address",
    );
  });

  it("takes its words from the copy module rather than writing them in the card", () => {
    assert.match(card(), /\{RELEASE_HOLD\}/);
    assert.ok(
      !card().includes("Let go of this hold"),
      "the sentence is written in two places, so the two can drift apart",
    );
  });

  // heldUntil is non-null only while the hold is running, and it is the service that decides that. A
  // control for a hold that has ended would offer to do the one thing that cannot be done, and would
  // answer with a sentence about a hold that ran out of time — true, and beside the point.
  it("is rendered only while the hold is running", () => {
    assert.match(card(), /heldUntil \?\s*\(\s*<form action=\{action\}>/);
    assert.equal(
      (card().match(/<form /g) ?? []).length,
      1,
      "the way back is a link, not a second form",
    );
  });

  it("gives every answer the action can produce a redirect, and returns nothing", () => {
    const action = textOf("src/app/book/actions/release.ts");

    assert.match(action, /^"use server";/);
    assert.match(
      action,
      /export async function release\(input: FormData\): Promise<void>/,
    );
    // One for a form this page could not have sent, one for a hold that was released, one for a hold
    // that had already ended. A fourth path with no redirect would leave a visitor staring at the page
    // they were already on, with nothing said about what their click did.
    assert.equal((action.match(/redirect\(/g) ?? []).length, 3);
  });
});
