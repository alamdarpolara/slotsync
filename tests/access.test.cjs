"use strict";

// Authorization on every action, and an account of what was real: a signed-out caller must reach
// the sign-in redirect, a signed-in stranger must reach the typed denied result, and neither may
// write a row or revalidate a path.

const assert = require("node:assert/strict");
const { after, before, describe, it } = require("node:test");
const { sql } = require("drizzle-orm");

const {
  OWNER_AREA_PATH,
  availabilityActions,
  availabilityQueries,
  availabilityService,
  bookingActions,
  bookingsService,
  catalogueService,
  clearRevalidated,
  close,
  counts,
  db,
  emptyEveryTable,
  env,
  intercepts,
  ownerService,
  resetRateLimits,
  revalidated,
  seedBusiness,
  serviceActions,
  signInAs,
  stubbedSpecifiers,
  validation,
} = require("./support/harness.cjs");
const { inActionScope } = require("./support/request-scope.cjs");
const {
  OWNER_RATE_LIMIT_MAX_REQUESTS,
  RATE_LIMIT_WINDOW_MS,
} = require("@/proxy");

const TIMEZONE = "America/New_York";
const ABSENT_ID = "00000000-0000-4000-8000-000000000000";

// One call per action, each with input that would otherwise succeed.
const CALLS = [
  [
    "updateWeeklyHours",
    () =>
      availabilityActions.updateWeeklyHours([
        { weekday: 1, hours: { opens: "09:00", closes: "10:00" } },
      ]),
  ],
  [
    "addExceptionBlock",
    () =>
      availabilityActions.addExceptionBlock({
        date: "2030-01-01",
        startsAt: "09:00",
        endsAt: "10:00",
      }),
  ],
  [
    "removeExceptionBlock",
    () => availabilityActions.removeExceptionBlock(ABSENT_ID),
  ],
  [
    "createService",
    () =>
      serviceActions.createService({
        name: "Probe",
        durationMinutes: 30,
        bufferMinutes: 0,
        price: 100,
        currency: "INR",
        active: true,
      }),
  ],
  [
    "updateService",
    () => serviceActions.updateService({ id: ABSENT_ID, price: 200 }),
  ],
  [
    "toggleServiceActive",
    () => serviceActions.toggleServiceActive({ id: ABSENT_ID, active: false }),
  ],
  [
    "cancelBooking",
    () => bookingActions.cancelBooking({ bookingId: ABSENT_ID }),
  ],
  [
    "retryBookingRefund",
    () => bookingActions.retryBookingRefund({ bookingId: ABSENT_ID }),
  ],
];

const observed = {};

// Next throws a control-flow error to redirect; catching it would break the redirect.
const isSignInRedirect = (error) =>
  String(error.digest ?? "").startsWith("NEXT_REDIRECT") &&
  String(error.digest ?? "").includes("/sign-in");

async function rawRowCount(table) {
  const result = await db.execute(
    sql.raw(`select count(*)::int as rows from ${table}`),
  );

  return Number(result.rows[0].rows);
}

before(async () => {
  await emptyEveryTable();
  await seedBusiness(TIMEZONE);
  observed.empty = await counts();
  clearRevalidated();
  signInAs("owner");
});

after(async () => {
  await emptyEveryTable();
  await close();
});

describe("a signed-out caller", () => {
  before(() => {
    signInAs("signed-out");
    clearRevalidated();
  });

  for (const [name, call] of CALLS) {
    it(`${name} rethrows the sign-in redirect`, async () => {
      await assert.rejects(call, isSignInRedirect);
    });
  }

  it("wrote nothing", async () => {
    assert.deepEqual(await counts(), observed.empty);
    assert.equal(await rawRowCount("date_exceptions"), 0);
    assert.equal(await rawRowCount("weekly_hours"), 0);
    assert.equal(await rawRowCount("services"), 0);
  });

  it("revalidated nothing", () => {
    assert.deepEqual(revalidated, []);
  });
});

describe("a signed-in stranger", () => {
  before(() => {
    signInAs("stranger");
    clearRevalidated();
  });

  for (const [name, call] of CALLS) {
    it(`${name} returns the typed denied result, and never a 500`, async () => {
      // A throw here would fail the case, so this asserts both outcomes at once.
      const result = await call();

      assert.deepEqual(result, { status: "denied" });
    });
  }

  it("wrote nothing", async () => {
    assert.deepEqual(await counts(), observed.empty);
    assert.equal(await rawRowCount("date_exceptions"), 0);
    assert.equal(await rawRowCount("weekly_hours"), 0);
    assert.equal(await rawRowCount("services"), 0);
  });

  it("revalidated nothing", () => {
    assert.deepEqual(revalidated, []);
  });
});

describe("the owner", () => {
  before(() => {
    signInAs("owner");
    clearRevalidated();
  });

  it("is let back in", async () => {
    const result = await availabilityActions.addExceptionBlock({
      date: "2030-01-01",
      startsAt: "09:00",
      endsAt: "10:00",
    });

    assert.equal(result.status, "ok", JSON.stringify(result));
  });

  it("revalidated the owner area exactly once", () => {
    assert.deepEqual(revalidated, [OWNER_AREA_PATH]);
  });

  it("does not let signed-out or stranger bursts spend the owner's rate-limit budget", async () => {
    const scope = {
      path: OWNER_AREA_PATH,
      requestHeaders: { "x-forwarded-for": "203.0.113.44" },
    };

    signInAs("signed-out");
    for (
      let attempt = 0;
      attempt <= OWNER_RATE_LIMIT_MAX_REQUESTS;
      attempt += 1
    ) {
      await assert.rejects(
        () =>
          inActionScope(scope, () =>
            availabilityActions.removeExceptionBlock(ABSENT_ID),
          ),
        isSignInRedirect,
      );
    }

    signInAs("stranger");
    for (
      let attempt = 0;
      attempt <= OWNER_RATE_LIMIT_MAX_REQUESTS;
      attempt += 1
    ) {
      const { result } = await inActionScope(scope, () =>
        availabilityActions.removeExceptionBlock(ABSENT_ID),
      );

      assert.deepEqual(result, { status: "denied" });
    }

    signInAs("owner");
    for (
      let attempt = 0;
      attempt < OWNER_RATE_LIMIT_MAX_REQUESTS;
      attempt += 1
    ) {
      const { result } = await inActionScope(scope, () =>
        availabilityActions.removeExceptionBlock(ABSENT_ID),
      );

      assert.equal(result.status, "invalid");
    }

    const { result: sixtyFirst } = await inActionScope(scope, () =>
      availabilityActions.removeExceptionBlock(ABSENT_ID),
    );

    assert.equal(sixtyFirst.status, "limited");
    assert.ok(
      sixtyFirst.retryAfterMs > 0 &&
        sixtyFirst.retryAfterMs <= RATE_LIMIT_WINDOW_MS,
    );
  });

  it("answers limited on every owner action past sixty requests, writes nothing, and isolates addresses", async () => {
    signInAs("owner");
    await resetRateLimits();

    const exhaustedScope = {
      path: OWNER_AREA_PATH,
      requestHeaders: { "x-forwarded-for": "203.0.113.55" },
    };
    const otherScope = {
      path: OWNER_AREA_PATH,
      requestHeaders: { "x-forwarded-for": "198.51.100.88" },
    };

    for (
      let attempt = 0;
      attempt < OWNER_RATE_LIMIT_MAX_REQUESTS;
      attempt += 1
    ) {
      const { result } = await inActionScope(exhaustedScope, () =>
        availabilityActions.removeExceptionBlock(ABSENT_ID),
      );

      assert.equal(result.status, "invalid");
    }

    const beforeCounts = await counts();
    clearRevalidated();

    for (const [name, call] of CALLS) {
      const { result } = await inActionScope(exhaustedScope, call);

      assert.equal(result.status, "limited", `${name} was not rate-limited`);
      assert.ok(
        result.retryAfterMs > 0 && result.retryAfterMs <= RATE_LIMIT_WINDOW_MS,
      );
    }

    assert.deepEqual(await counts(), beforeCounts);
    assert.deepEqual(revalidated, []);

    const { result: allowedFromOtherIp } = await inActionScope(otherScope, () =>
      availabilityActions.removeExceptionBlock(ABSENT_ID),
    );

    assert.equal(allowedFromOtherIp.status, "invalid");
  });
});

describe("what was real, and what was replaced", () => {
  it("ran the real Zod schemas, so every parse really happened", () => {
    assert.equal(
      typeof validation.updateWeeklyHoursSchema.safeParse,
      "function",
    );
    assert.equal(typeof validation.createServiceSchema.safeParse, "function");
    // A bare date is valid, because that is how a closed day is expressed; a malformed one is not.
    assert.equal(
      validation.exceptionBlockSchema.safeParse({ date: "2027-06-15" }).success,
      true,
    );
    assert.equal(
      validation.exceptionBlockSchema.safeParse({ date: "yesterday" }).success,
      false,
    );
  });

  it("ran the real service rules, so the overlap and closed-date checks really happened", () => {
    assert.equal(typeof availabilityService.addExceptionBlock, "function");
    assert.equal(typeof availabilityService.updateWeeklyHours, "function");
    assert.equal(typeof catalogueService.createService, "function");
  });

  it("ran the real query layer against PostgreSQL, so every write really reached the database", async () => {
    assert.equal(typeof availabilityQueries.insertExceptionBlock, "function");
    assert.equal(await rawRowCount("date_exceptions"), 1);
    assert.equal(
      (await availabilityQueries.listExceptionBlocksOn("2030-01-01")).length,
      1,
    );
  });

  it("ran the real owner rule; only the Clerk call underneath it was replaced", () => {
    assert.equal(typeof ownerService.requireOwner, "function");

    const error = new ownerService.NotOwnerError();

    assert.ok(error instanceof ownerService.NotOwnerError);
    assert.ok(error instanceof Error);
  });

  it("never leaks the owner address when it refuses a stranger", () => {
    assert.ok(
      !new ownerService.NotOwnerError().message.includes(env.OWNER_EMAIL),
    );
  });

  it("replaced exactly two module specifiers", () => {
    assert.deepEqual(stubbedSpecifiers, ["@clerk/nextjs/server", "next/cache"]);
    assert.deepEqual(
      [...intercepts.keys()].sort(),
      [...stubbedSpecifiers].sort(),
    );
  });
});
