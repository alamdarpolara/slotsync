"use strict";

// The page's one read, against a real database: what it offers, what it decides, how many times it
// touches the clock and the settings row, and what it does with a stored row it cannot make a grid
// from. Nothing here renders anything; the markup is a later prompt.

const assert = require("node:assert/strict");
const { after, before, describe, it } = require("node:test");
const { eq, inArray } = require("drizzle-orm");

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
  matching,
} = require("./support/count-statements.cjs");
const { countedClockReads } = require("./support/count-clock-reads.cjs");

const { readBookingPage } = require("@/services/booking");
const { readBookQuery } = require("@/validation/book");
const { BOOK_NOTICES } = require("@/lib/links");

const TIMEZONE = "America/New_York";
const INTERVAL = 30;
const DATE = "2027-06-15";
const NEVER_EXISTED = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";

// Derived from the calendar rather than hardcoded, so the fixture follows the date.
const weekdayOf = (date) => new Date(`${date}T12:00:00Z`).getUTCDay();
const WEEKDAY = weekdayOf(DATE);

// 19:00 on the last day of 2026 where the business is, and the first of January in UTC: one instant,
// two dates, which is what makes it worth pinning.
const NOW = new Date("2027-01-01T00:00:00.000Z");
const DEFAULT_DATE = time.todayIn(TIMEZONE, NOW);
const DEFAULT_WEEKDAY = weekdayOf(DEFAULT_DATE);

const observed = {};

async function clearDay() {
  await db.delete(schema.bookings);
  await db.delete(schema.dateExceptions);
  await db.delete(schema.weeklyHours);
  await db.insert(schema.weeklyHours).values([
    { weekday: WEEKDAY, opens: "09:00", closes: "17:00" },
    { weekday: DEFAULT_WEEKDAY, opens: "09:00", closes: "17:00" },
  ]);
}

async function closeDate(date) {
  await db.delete(schema.dateExceptions);
  await db.insert(schema.dateExceptions).values({
    date,
    startsAt: null,
    endsAt: null,
  });
}

const instantOf = (date, wallClock) =>
  time.localToUtc(TIMEZONE, date, wallClock).instant;

// One hour for a service that lasts one, so a single booking takes the whole day.
async function singleSlotDay() {
  await db.delete(schema.bookings);
  await db.delete(schema.dateExceptions);
  await db.delete(schema.weeklyHours);
  await db.insert(schema.weeklyHours).values({
    weekday: WEEKDAY,
    opens: "09:00",
    closes: "10:00",
  });
}

function collector() {
  const findings = [];

  return { findings, onDegraded: (finding) => findings.push(finding) };
}

// The read as the page calls it: one pinned instant, and no console noise from the default reporter.
function pageFor(query, options = {}) {
  return readBookingPage(readBookQuery(query), {
    now: NOW,
    onDegraded: () => {},
    ...options,
  });
}

// The invariants every case shares, so a state cannot arrive with data that contradicts it.
const WITH_A_SERVICE = new Set([
  "closed_date",
  "day_not_operated",
  "all_slots_past",
  "no_slots_left",
  "service_degraded",
  "slots",
]);

function assertCoherent(page) {
  assert.equal(page.slots.length > 0, page.state === "slots", page.state);
  assert.equal(
    page.selected !== null,
    WITH_A_SERVICE.has(page.state),
    `${page.state} with selected ${page.selected && page.selected.name}`,
  );
  // The navigator's two facts: today is known as soon as the timezone is, and a zone label
  // describes a day, so there is one exactly when there is a day.
  assert.equal(page.today !== null, page.business !== null, page.state);
  assert.equal(page.zoneLabel !== null, page.date !== null, page.state);
  // A refusal is either one of the six a link may carry or nothing. And a link the read could not
  // parse at all carries nothing: the state that says so is the one state where trusting any of it
  // would be a guess.
  assert.ok(
    page.notice === null || BOOK_NOTICES.includes(page.notice),
    `${page.state} with notice ${page.notice}`,
  );

  if (page.state === "malformed_link") {
    assert.equal(page.notice, null);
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
  observed.longer = await addService({
    name: "Colour",
    durationMinutes: 90,
    price: 450000,
  });
  observed.retired = await addService({
    name: "Retired",
    durationMinutes: 60,
    active: false,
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

describe("what the page offers", () => {
  before(clearDay);

  it("shows the picker when the link names no service", async () => {
    const page = await pageFor({});

    assert.equal(page.state, "picker");
    assert.equal(page.selected, null);
    assert.deepEqual(page.slots, []);
    assert.deepEqual(
      page.services.map((service) => service.name),
      ["Colour", "Haircut", "Odd"],
    );
    assertCoherent(page);
  });

  it("leaves a retired service out of the catalogue", async () => {
    const page = await pageFor({});

    assert.ok(
      !page.services.some((service) => service.id === observed.retired.id),
    );
  });

  // The picker can see this coming, so it does not offer a choice whose only outcome is the
  // degraded notice: 45 minutes is not a whole number of 30, and no other date changes that.
  it("marks a service no date could produce a slot for", async () => {
    const page = await pageFor({});

    assert.deepEqual(
      page.services.map((service) => [service.name, service.bookable]),
      [
        ["Colour", true],
        ["Haircut", true],
        ["Odd", false],
      ],
    );
    assertCoherent(page);
  });

  // The same duration on a grid it divides, which is the point: the flag describes the pair, not
  // the service, so a coarser grid moves it rather than the catalogue changing.
  it("marks the same services against a grid they fit", async () => {
    await db.delete(schema.businessSettings);
    await seedBusiness(TIMEZONE, 45);

    try {
      const page = await pageFor({});

      assert.deepEqual(
        page.services.map((service) => [service.name, service.bookable]),
        [
          ["Colour", true],
          ["Haircut", false],
          ["Odd", true],
        ],
      );
    } finally {
      await db.delete(schema.businessSettings);
      await seedBusiness(TIMEZONE, INTERVAL);
    }
  });

  it("hands the markup only the columns a visitor may see", async () => {
    const page = await pageFor({ service: observed.plain.id, date: DATE });
    const shown = [
      "bookable",
      "currency",
      "description",
      "durationMinutes",
      "id",
      "name",
      "price",
    ];

    assert.deepEqual(Object.keys(page.selected).sort(), shown);

    for (const service of page.services) {
      assert.deepEqual(Object.keys(service).sort(), shown);
    }
  });

  it("names a service the catalogue has retired", async () => {
    const page = await pageFor({ service: observed.retired.id });

    assert.equal(page.state, "service_not_found");
    assert.equal(page.selected, null);
    assertCoherent(page);
  });

  it("names a service that was never there", async () => {
    const page = await pageFor({ service: NEVER_EXISTED, date: DATE });

    assert.equal(page.state, "service_not_found");
    assertCoherent(page);
  });

  it("answers for a link that cannot be honoured", async () => {
    const page = await pageFor({ service: "haircut" });

    assert.equal(page.state, "malformed_link");
    assert.equal(page.date, null);
    // The picker is still listed, because it is the way back to a working page.
    assert.equal(page.services.length, 3);
    assertCoherent(page);
  });

  it("answers for a business that has not been set up", async () => {
    await db.delete(schema.businessSettings);

    try {
      const page = await pageFor({ service: observed.plain.id, date: DATE });

      assert.equal(page.state, "not_configured");
      assert.equal(page.business, null);
      assert.deepEqual(page.services, []);
      assert.deepEqual(page.slots, []);
      assertCoherent(page);
    } finally {
      await seedBusiness(TIMEZONE, INTERVAL);
    }
  });
});

describe("a refusal the link is carrying", () => {
  before(clearDay);

  it("reports it beside the day, and leaves the day exactly as it was", async () => {
    const plain = await pageFor({ service: observed.plain.id, date: DATE });
    const carried = await pageFor({
      service: observed.plain.id,
      date: DATE,
      notice: "just_taken",
    });

    assert.equal(plain.notice, null);
    assert.equal(carried.notice, "just_taken");

    // Additive, which is the whole claim: a refusal explains the times below it and does not replace
    // them, so every other fact about the page is the same one the unexplained link produced.
    assert.equal(carried.state, plain.state);
    assert.equal(carried.state, "slots");
    assert.deepEqual(carried.slots, plain.slots);
    assert.equal(carried.date, plain.date);
    assert.equal(carried.zoneLabel, plain.zoneLabel);
    assert.deepEqual(carried.selected, plain.selected);
    assertCoherent(carried);
  });

  it("carries each of the six without becoming a state of its own", async () => {
    for (const notice of BOOK_NOTICES) {
      const page = await pageFor({
        service: observed.plain.id,
        date: DATE,
        notice,
      });

      assert.equal(page.notice, notice);
      assert.equal(page.state, "slots", notice);
      assertCoherent(page);
    }
  });

  it("keeps the day it explains when the refusal is the only thing in the link", async () => {
    const page = await pageFor({ notice: "slot_not_offered" });

    assert.equal(page.notice, "slot_not_offered");
    // No service named, so the picker — and today where the business is, which is the day the
    // navigator above the refusal will describe.
    assert.equal(page.state, "picker");
    assert.equal(page.date, DEFAULT_DATE);
    assertCoherent(page);
  });

  it("trusts nothing in a link it could not read, the refusal included", async () => {
    const page = await pageFor({
      service: observed.plain.id,
      date: DATE,
      notice: "banana",
    });

    assert.equal(page.state, "malformed_link");
    assert.equal(page.notice, null);
    assert.equal(page.date, null);
    assertCoherent(page);
  });

  it("reports the refusal even when there is no business to show it to", async () => {
    await db.delete(schema.businessSettings);

    try {
      const page = await pageFor({
        service: observed.plain.id,
        date: DATE,
        notice: "just_taken",
      });

      // What the link said is what the link said; which sentence the page renders is the page's
      // decision, and it renders the one about the business rather than the one about the time.
      assert.equal(page.state, "not_configured");
      assert.equal(page.business, null);
      assert.equal(page.notice, "just_taken");
      assertCoherent(page);
    } finally {
      await seedBusiness(TIMEZONE, INTERVAL);
    }
  });

  it("costs no statement, because it comes from the link and not from the database", async () => {
    const plain = await countedStatements(() =>
      pageFor({ service: observed.plain.id, date: DATE }),
    );
    const carried = await countedStatements(() =>
      pageFor({ service: observed.plain.id, date: DATE, notice: "just_taken" }),
    );

    assert.equal(carried.statements.length, plain.statements.length);
    assert.equal(carried.result.notice, "just_taken");
  });
});

describe("one request, one read of each", () => {
  before(clearDay);

  it("reads the clock once, and not at all when the caller pinned it", async () => {
    const pinned = await countedClockReads(() => pageFor({}));

    assert.equal(pinned.reads, 0, "the caller's instant was enough");

    const unpinned = await countedClockReads(() =>
      readBookingPage(readBookQuery({}), { onDegraded: () => {} }),
    );

    assert.equal(unpinned.reads, 1, "one read for the whole page");
  });

  it("defaults the date to today where the business is", async () => {
    const page = await pageFor({ service: observed.plain.id });

    assert.equal(page.date, DEFAULT_DATE);
    assert.notEqual(
      DEFAULT_DATE,
      time.todayIn("UTC", NOW),
      "the same instant is already the next day in UTC",
    );
    // One instant decided both: the date it fell on, and that the day's window had closed at 17:00.
    assert.equal(page.state, "all_slots_past");
    assertCoherent(page);
  });

  it("reads the settings row once, whichever way the page is reached", async () => {
    const picker = await countedStatements(() => pageFor({}));

    assert.equal(matching(picker.statements, /from "business_settings"/), 1);

    const selected = await countedStatements(() =>
      pageFor({ service: observed.plain.id, date: DATE }),
    );

    assert.equal(matching(selected.statements, /from "business_settings"/), 1);
  });

  it("lists the catalogue once, and lets the slots read fetch the service it was given", async () => {
    const { statements } = await countedStatements(() =>
      pageFor({ service: observed.plain.id, date: DATE }),
    );

    const listed = /from "services" where "services"\."active"/;
    const byId = /from "services" where "services"\."id"/;

    assert.equal(matching(statements, listed), 1);
    assert.equal(
      matching(statements, byId),
      1,
      "the slots read re-reads the row, which is how one that vanished mid-request is noticed",
    );
  });
});

describe("the day, in the page's own words", () => {
  before(clearDay);

  it("shows the grid when the day has slots left", async () => {
    const page = await pageFor({ service: observed.plain.id, date: DATE });

    assert.equal(page.state, "slots");
    assert.ok(page.slots.length > 0);
    assert.equal(page.selected.id, observed.plain.id);
    assert.equal(page.business.timezone, TIMEZONE);
    assertCoherent(page);
  });

  it("names a date the owner closed", async () => {
    await closeDate(DATE);

    const page = await pageFor({ service: observed.plain.id, date: DATE });

    assert.equal(page.state, "closed_date");
    assertCoherent(page);
  });

  it("names a day the business does not operate", async () => {
    await db.delete(schema.dateExceptions);
    await db.delete(schema.weeklyHours);
    await db.insert(schema.weeklyHours).values({
      weekday: DEFAULT_WEEKDAY,
      opens: "09:00",
      closes: "17:00",
    });

    const page = await pageFor({ service: observed.plain.id, date: DATE });

    assert.equal(page.state, "day_not_operated");
    assertCoherent(page);
  });

  it("names a day whose slots have all gone by", async () => {
    await clearDay();

    const page = await pageFor(
      { service: observed.plain.id, date: DATE },
      { now: instantOf(DATE, "23:00") },
    );

    assert.equal(page.state, "all_slots_past");
    assertCoherent(page);
  });

  it("names a day that is fully booked", async () => {
    await singleSlotDay();
    await addBooking({
      serviceId: observed.plain.id,
      startsAt: instantOf(DATE, "09:00"),
      endsAt: instantOf(DATE, "10:00"),
      status: "confirmed",
    });

    const page = await pageFor(
      { service: observed.plain.id, date: DATE },
      { now: instantOf(DATE, "08:00") },
    );

    assert.equal(page.state, "no_slots_left");
    assert.deepEqual(page.slots, []);
    assertCoherent(page);
  });
});

describe("a stored row that cannot produce a grid", () => {
  before(clearDay);

  it("degrades that service and keeps the page", async () => {
    const watched = collector();
    const page = await pageFor(
      { service: observed.offGrid.id, date: DATE },
      watched,
    );

    assert.equal(page.state, "service_degraded");
    assert.deepEqual(page.slots, []);
    assert.equal(page.selected.id, observed.offGrid.id);
    assert.equal(page.services.length, 3, "the picker is still whole");
    assert.equal(page.business.name, "Acceptance Studio");
    assertCoherent(page);
  });

  it("reports the row rather than swallowing it", async () => {
    const watched = collector();

    await pageFor({ service: observed.offGrid.id, date: DATE }, watched);

    assert.equal(watched.findings.length, 1);
    assert.equal(watched.findings[0].serviceId, observed.offGrid.id);
    assert.equal(watched.findings[0].reason, "duration_off_grid");
    assert.match(watched.findings[0].message, /45 minutes/);
  });

  it("still offers the services whose rows are sound", async () => {
    const page = await pageFor({ service: observed.plain.id, date: DATE });

    assert.equal(page.state, "slots");
  });
});

describe("the day the navigator moves through", () => {
  before(clearDay);

  it("hands over today from the same instant as the date", async () => {
    const page = await pageFor({ service: observed.plain.id });

    assert.equal(page.today, DEFAULT_DATE);
    assert.equal(
      page.date,
      page.today,
      "no day in the link, so the day is today",
    );
  });

  it("keeps today where it is when the link names another day", async () => {
    const page = await pageFor({ service: observed.plain.id, date: DATE });

    assert.equal(page.date, DATE);
    assert.equal(page.today, DEFAULT_DATE);
    assert.notEqual(
      page.today,
      page.date,
      "the link is for a day that is not today",
    );
  });

  it("names the zone for the day being shown, not for the day it is", async () => {
    const page = await pageFor({ service: observed.plain.id, date: DATE });

    // The request is pinned to January and the day shown is in June, so the offset has to come from
    // the day: a label sampled from the clock would name standard time for a summer day.
    assert.equal(page.zoneLabel, "Eastern Daylight Time (GMT-04:00)");
    assert.equal(
      time.zoneLabelFor(TIMEZONE, DEFAULT_DATE),
      "Eastern Standard Time (GMT-05:00)",
    );
  });

  it("has no day to describe when the link cannot be honoured", async () => {
    const page = await pageFor({ service: "haircut" });

    assert.equal(page.date, null);
    assert.equal(page.zoneLabel, null);
    assert.equal(
      page.today,
      DEFAULT_DATE,
      "today is known even when the day is not",
    );
  });

  it("knows no day at all when the business has not been set up", async () => {
    await db.delete(schema.businessSettings);

    try {
      const page = await pageFor({ service: observed.plain.id, date: DATE });

      assert.equal(page.today, null);
      assert.equal(page.zoneLabel, null);
      assert.equal(page.date, null);
    } finally {
      await seedBusiness(TIMEZONE, INTERVAL);
    }
  });
});

describe("a public read", () => {
  before(clearDay);

  it("wrote nothing while answering", async () => {
    const before = await counts();

    await pageFor({ service: observed.plain.id, date: DATE });

    assert.deepEqual(await counts(), before);
  });
});

describe("a price the page cannot format", () => {
  // Two rows, because "once per render" is only distinguishable from "once per row" when a second
  // row would otherwise have repeated the report. Both durations fit the grid, so neither is the
  // degraded case: a price that cannot be shown still leaves every time on the day true.
  before(async () => {
    await clearDay();

    observed.token = await addService({
      name: "Token",
      durationMinutes: 60,
      price: 123_450,
      currency: "XYZ",
    });
    observed.credit = await addService({
      name: "Credit",
      durationMinutes: 30,
      price: 500,
      currency: "ABC",
    });
  });

  after(async () => {
    await db
      .delete(schema.services)
      .where(
        inArray(schema.services.id, [observed.token.id, observed.credit.id]),
      );
  });

  // The report collected rather than printed, the way the degraded one is.
  function money() {
    const findings = [];

    return {
      findings,
      options: {
        onUnformattablePrices: (finding) => findings.push(finding),
      },
    };
  }

  it("keeps the row in the catalogue, and still bookable", async () => {
    const watched = money();
    const page = await pageFor({}, watched.options);
    const token = page.services.find(
      (service) => service.id === observed.token.id,
    );

    assert.equal(page.state, "picker");
    assert.equal(token.bookable, true);
    assert.equal(token.currency, "XYZ");
    assert.equal(token.price, 123_450);
  });

  it("reports the codes once for the whole read, not once per row", async () => {
    const watched = money();

    await pageFor({}, watched.options);

    assert.equal(watched.findings.length, 1);
    assert.deepEqual([...watched.findings[0].codes].sort(), ["ABC", "XYZ"]);
    assert.equal(watched.findings[0].serviceCount, 2);
    // One stored label per affected row, in the catalogue's own order — by name, so Credit (ABC)
    // comes before Token (XYZ). This is the only place the bare integer is still read now that a
    // customer is told the price is unavailable.
    assert.deepEqual(watched.findings[0].storedPrices, [
      "ABC 500",
      "XYZ 123450",
    ]);
  });

  it("names a repeated code once and counts every row it is on", async () => {
    const voucher = await addService({
      name: "Voucher",
      durationMinutes: 60,
      price: 250,
      currency: "XYZ",
    });
    const watched = money();

    try {
      await pageFor({}, watched.options);

      assert.equal(watched.findings.length, 1);
      assert.deepEqual([...watched.findings[0].codes].sort(), ["ABC", "XYZ"]);
      assert.equal(
        watched.findings[0].serviceCount,
        3,
        "one line for three rows",
      );
    } finally {
      await db
        .delete(schema.services)
        .where(eq(schema.services.id, voucher.id));
    }
  });

  it("warns once by default, and names the stored amounts it cannot show", async () => {
    const warnings = [];
    const original = console.warn;
    console.warn = (message) => warnings.push(String(message));

    try {
      await readBookingPage(readBookQuery({}), {
        now: NOW,
        onDegraded: () => {},
      });
    } finally {
      console.warn = original;
    }

    assert.equal(warnings.length, 1, warnings.join("\n"));
    assert.match(warnings[0], /Cannot show a price/);
    assert.match(warnings[0], /2 services/);
    assert.match(warnings[0], /XYZ/);
    assert.match(warnings[0], /ABC/);
    assert.match(warnings[0], /XYZ 123450/);
    assert.match(warnings[0], /ABC 500/);
    assert.ok(
      !/Price unavailable/.test(warnings[0]),
      "the sentence a customer reads is the page's, not the log's",
    );
  });

  it("reports the same once when the link names a day", async () => {
    const watched = money();
    const page = await pageFor(
      { service: observed.token.id, date: DATE },
      watched.options,
    );

    assert.equal(page.state, "slots", "the row keeps its day");
    assert.equal(page.slots.length > 0, true);
    assert.equal(watched.findings.length, 1);
    assertCoherent(page);
  });

  it("says nothing once the rows are out of the catalogue", async () => {
    await db
      .update(schema.services)
      .set({ active: false })
      .where(
        inArray(schema.services.id, [observed.token.id, observed.credit.id]),
      );

    const watched = money();
    const page = await pageFor({}, watched.options);

    assert.deepEqual(watched.findings, []);
    assert.equal(page.services.length, 3, "Haircut, Colour and Odd");
  });
});
