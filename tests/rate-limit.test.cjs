"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readdirSync } = require("node:fs");
const { join } = require("node:path");
const { after, before, beforeEach, describe, it } = require("node:test");
const { eq, sql } = require("drizzle-orm");

const { inActionScope } = require("./support/request-scope.cjs");

const {
  addBooking,
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");
const {
  ROOT,
  readSource,
  repoRelative,
  sourcesInSrc,
  sourcesUnder,
  stripComments,
} = require("./support/sources.cjs");

const { pay } = require("@/app/book/actions/pay");
const { hold } = require("@/app/book/actions/hold");
const { HOLD_MINUTES } = require("@/config/booking");
const { BOOK_NOTICES, bookHref, holdHref, holdPath } = require("@/lib/links");
const {
  noticeCopyFor,
  payNoticeCopyFor,
  PAY_FIELDS,
} = require("@/components/book/state-copy");
const {
  OWNER_RATE_LIMIT_MAX_REQUESTS,
  RATE_LIMIT_MAX_REQUESTS,
  RATE_LIMIT_WINDOW_MS,
  SHARED_RATE_LIMIT_KEY,
  clientAddressFor,
  rateLimitBucketCount,
  rateLimitKeyFor,
  resetRateLimits,
  takeRequest,
} = require("@/proxy");

const TIMEZONE = "Asia/Kolkata";
const DATE = "2027-06-24";
const STARTS_AT = new Date("2027-06-24T05:00:00.000Z");
const ENDS_AT = new Date("2027-06-24T06:00:00.000Z");

const ONE = "203.0.113.7";
const TWO = "198.51.100.23";

const headersFor = (address, extra = {}) =>
  address === null ? extra : { "x-forwarded-for": address, ...extra };

const observed = {};

const take = (key, now) => takeRequest(key, now);

async function budgetOf(key, now) {
  let allowed = 0;

  while ((await take(key, now + allowed)).status === "allowed") {
    allowed += 1;

    assert.ok(
      allowed < RATE_LIMIT_MAX_REQUESTS * 4,
      "the budget never ran out",
    );
  }

  return allowed;
}

before(async () => {
  await emptyEveryTable();
  await seedBusiness(TIMEZONE, 30);
  observed.haircut = await addService({
    name: "Haircut",
    durationMinutes: 60,
    price: 120000,
  });
});

after(async () => {
  await close();
});

describe("the budget one key gets", () => {
  beforeEach(async () => {
    await resetRateLimits();
  });

  it("is twenty requests, which is the constant and not a mood", async () => {
    assert.equal(RATE_LIMIT_MAX_REQUESTS, 20);
    assert.equal(
      await budgetOf("203.0.113.7:hold", 0),
      RATE_LIMIT_MAX_REQUESTS,
    );
  });

  it("answers allowed under the limit and on the request that reaches it", async () => {
    const key = `${ONE}:hold`;

    for (let request = 1; request < RATE_LIMIT_MAX_REQUESTS; request += 1) {
      assert.deepEqual(
        await take(key, request),
        { status: "allowed" },
        `#${request}`,
      );
    }

    assert.deepEqual(await take(key, RATE_LIMIT_MAX_REQUESTS), {
      status: "allowed",
    });
  });

  it("refuses the one past it, and says how long is left of the window", async () => {
    const key = `${ONE}:hold`;

    for (let request = 0; request < RATE_LIMIT_MAX_REQUESTS; request += 1) {
      await take(key, 0);
    }

    const refused = await take(key, 1_000);

    assert.equal(refused.status, "limited");
    assert.equal(refused.retryAfterMs, RATE_LIMIT_WINDOW_MS - 1_000);

    assert.equal((await take(key, 2_000)).status, "limited");
    assert.equal((await take(key, RATE_LIMIT_WINDOW_MS - 1)).status, "limited");
  });

  it("is the hold's own window, and expires with it", async () => {
    assert.equal(RATE_LIMIT_WINDOW_MS, HOLD_MINUTES * 60_000);

    const key = `${ONE}:order`;

    for (let request = 0; request <= RATE_LIMIT_MAX_REQUESTS; request += 1) {
      await take(key, 0);
    }

    assert.equal((await take(key, RATE_LIMIT_WINDOW_MS - 1)).status, "limited");

    const after = await take(key, RATE_LIMIT_WINDOW_MS);

    assert.deepEqual(after, { status: "allowed" });
    assert.equal(
      await budgetOf(key, RATE_LIMIT_WINDOW_MS),
      RATE_LIMIT_MAX_REQUESTS - 1,
    );
  });

  it("counts no request it refused, so waiting out the window is not made longer by asking", async () => {
    const key = `${ONE}:hold`;

    for (let request = 0; request <= RATE_LIMIT_MAX_REQUESTS; request += 1) {
      await take(key, 0);
    }

    for (let request = 0; request < 30; request += 1) {
      assert.equal((await take(key, 10 + request)).status, "limited");
    }

    assert.equal((await take(key, RATE_LIMIT_WINDOW_MS)).status, "allowed");
    assert.equal(
      await budgetOf(key, RATE_LIMIT_WINDOW_MS),
      RATE_LIMIT_MAX_REQUESTS - 1,
      "the refusals extended the window they were refused in",
    );
  });

  it("gives one key per class, so paying for a hold does not spend the budget for holding one", async () => {
    const holding = `${ONE}:hold`;
    const paying = `${ONE}:order`;

    assert.notEqual(holding, paying);

    for (let request = 0; request <= RATE_LIMIT_MAX_REQUESTS; request += 1) {
      await take(holding, 0);
    }

    assert.equal((await take(holding, 1)).status, "limited");
    assert.equal(
      (await take(paying, 1)).status,
      "allowed",
      "one budget covered both kinds of write",
    );
    assert.equal(await budgetOf(paying, 2), RATE_LIMIT_MAX_REQUESTS - 1);
  });

  it("gives the owner class sixty requests per window in its own key, isolated from hold and order", async () => {
    assert.equal(OWNER_RATE_LIMIT_MAX_REQUESTS, 60);

    const header = new Headers({ "x-forwarded-for": ONE });
    const ownerKey = rateLimitKeyFor(header, "owner");
    const holdKey = rateLimitKeyFor(header, "hold");
    const orderKey = rateLimitKeyFor(header, "order");

    assert.equal(ownerKey, `${ONE}:owner`);
    assert.equal(new Set([ownerKey, holdKey, orderKey]).size, 3);

    for (let request = 0; request <= RATE_LIMIT_MAX_REQUESTS; request += 1) {
      await take(holdKey, 0);
      await take(orderKey, 0);
    }

    assert.equal((await take(holdKey, 1)).status, "limited");
    assert.equal((await take(orderKey, 1)).status, "limited");

    for (
      let request = 1;
      request <= OWNER_RATE_LIMIT_MAX_REQUESTS;
      request += 1
    ) {
      assert.deepEqual(
        await takeRequest(ownerKey, request, OWNER_RATE_LIMIT_MAX_REQUESTS),
        { status: "allowed" },
      );
    }

    const sixtyFirst = await takeRequest(
      ownerKey,
      1_500,
      OWNER_RATE_LIMIT_MAX_REQUESTS,
    );

    assert.equal(sixtyFirst.status, "limited");
    assert.equal(sixtyFirst.retryAfterMs, RATE_LIMIT_WINDOW_MS - 1_499);
  });
});

describe("the key a request is counted under", () => {
  beforeEach(async () => {
    await resetRateLimits();
  });

  it("is the first entry of x-forwarded-for, which is the client and not the proxies", () => {
    const header = new Headers({
      "x-forwarded-for": `${ONE}, 70.41.3.18, 150.172.238.178`,
    });

    assert.equal(clientAddressFor(header), ONE);
    assert.equal(rateLimitKeyFor(header, "hold"), `${ONE}:hold`);
  });

  it("falls back to x-real-ip when nothing forwarded the request", () => {
    const header = new Headers({ "x-real-ip": TWO });

    assert.equal(clientAddressFor(header), TWO);
    assert.equal(rateLimitKeyFor(header, "order"), `${TWO}:order`);
  });

  it("prefers the forwarded entry when both are present", () => {
    const header = new Headers({ "x-forwarded-for": ONE, "x-real-ip": TWO });

    assert.equal(clientAddressFor(header), ONE);
  });

  it("puts every request with no address in one named shared bucket", () => {
    const header = new Headers();

    assert.equal(clientAddressFor(header), null);
    assert.equal(
      rateLimitKeyFor(header, "hold"),
      `${SHARED_RATE_LIMIT_KEY}:hold`,
    );
    assert.equal(SHARED_RATE_LIMIT_KEY, "shared");
  });

  it("reads an empty or whitespace entry as no address at all", () => {
    for (const forwarded of ["", "   ", ", ", " ,"]) {
      const header = new Headers({ "x-forwarded-for": forwarded });

      assert.equal(
        clientAddressFor(header),
        null,
        `"${forwarded}" was read as an address`,
      );
    }

    assert.equal(
      clientAddressFor(new Headers({ "x-forwarded-for": ` ${ONE} , ${TWO}` })),
      ONE,
    );
  });

  it("carries no hold token, so one address is one budget however many holds it posts", () => {
    const header = new Headers({ "x-forwarded-for": ONE });

    assert.equal(rateLimitKeyFor(header, "hold"), `${ONE}:hold`);
    assert.ok(!rateLimitKeyFor(header, "hold").includes("hold:"));

    assert.equal(
      new Set([
        rateLimitKeyFor(header, "hold"),
        rateLimitKeyFor(new Headers({ "x-forwarded-for": ONE }), "hold"),
      ]).size,
      1,
      "the same address was counted twice",
    );
  });

  it("gives two addresses two budgets, which is what makes the key a key", async () => {
    for (let request = 0; request <= RATE_LIMIT_MAX_REQUESTS; request += 1) {
      await take(`${ONE}:hold`, 0);
    }

    assert.equal((await take(`${ONE}:hold`, 1)).status, "limited");
    assert.equal((await take(`${TWO}:hold`, 1)).status, "allowed");
    assert.equal(await budgetOf(`${TWO}:hold`, 2), RATE_LIMIT_MAX_REQUESTS - 1);
  });
});

describe("PostgreSQL rate_limit_buckets store, pruning, non-eviction, and multi-instance concurrency", () => {
  beforeEach(async () => {
    await resetRateLimits();
  });

  it("ships migration 0017 with rate_limit_buckets_window_started_idx and rate_limit_buckets_count_positive", async () => {
    const migrations = readdirSync(join(ROOT, "drizzle")).filter((f) =>
      /^0017_.*\.sql$/.test(f),
    );
    assert.equal(migrations.length, 1);

    await assert.rejects(
      () =>
        db.insert(schema.rateLimitBuckets).values({
          key: "zero-count:hold",
          windowStartedAt: new Date(0),
          count: 0,
        }),
      (err) =>
        (err?.cause?.code ?? err?.code) === "23514" &&
        String(err?.cause?.constraint ?? err?.constraint).includes(
          "rate_limit_buckets_count_positive",
        ),
    );
  });

  it("keeps one row per live key and prunes expired windows automatically", async () => {
    for (let index = 0; index < 10; index += 1) {
      await take(`203.0.113.${index}:hold`, 0);
    }
    assert.equal(await rateLimitBucketCount(), 10);

    await take("203.0.113.7:hold", 0);
    assert.equal(await rateLimitBucketCount(), 10);

    await take("198.51.100.23:hold", RATE_LIMIT_WINDOW_MS);
    assert.equal(
      await rateLimitBucketCount(),
      1,
      "ten expired windows were pruned when the new window began",
    );
  });

  it("retains >256 active keys in PostgreSQL without failing open on the oldest exhausted address", async () => {
    const oldest = "203.0.113.1:hold";
    for (let request = 0; request <= RATE_LIMIT_MAX_REQUESTS; request += 1) {
      await take(oldest, 0);
    }
    assert.equal((await take(oldest, 1)).status, "limited");

    for (let index = 2; index <= 300; index += 1) {
      await take(`198.51.100.${index}:hold`, index);
    }

    assert.equal(await rateLimitBucketCount(), 300);
    assert.equal(
      (await take(oldest, 500)).status,
      "limited",
      "oldest exhausted bucket survived 299 additional active addresses without failing open",
    );
  });

  it("counts concurrent multi-instance requests atomically in PostgreSQL with zero over-admission", async () => {
    await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        db.transaction((tx) => tx.execute(sql.raw(`select ${i + 1}`))),
      ),
    );

    const key = "198.51.100.99:hold";
    const now = 10_000;
    const verdicts = await Promise.all(
      Array.from({ length: 30 }, () => takeRequest(key, now)),
    );

    const allowed = verdicts.filter((v) => v.status === "allowed").length;
    const limited = verdicts.filter((v) => v.status === "limited").length;
    assert.equal(allowed, RATE_LIMIT_MAX_REQUESTS);
    assert.equal(limited, 30 - RATE_LIMIT_MAX_REQUESTS);

    const [stored] = await db
      .select()
      .from(schema.rateLimitBuckets)
      .where(eq(schema.rateLimitBuckets.key, key));
    assert.equal(stored.count, RATE_LIMIT_MAX_REQUESTS + 1);
  });
});

describe("which paths count against it, asserted over the source", () => {
  const callers = () =>
    sourcesInSrc()
      .filter((file) => /takeRequest\(/.test(stripComments(readSource(file))))
      .map(repoRelative)
      .filter(
        (relative) =>
          relative !== "src/proxy.ts" &&
          relative !== "src/services/rate-limit.ts",
      );

  it("is re-exported from src/proxy.ts over src/services/rate-limit.ts and imported by all three write classes", () => {
    const proxy = readSource("src/proxy.ts");
    const service = readSource("src/services/rate-limit.ts");

    assert.match(proxy, /from "@\/services\/rate-limit"/);
    assert.match(service, /export async function takeRequest\(/);
    assert.match(service, /export function rateLimitKeyFor\(/);
    assert.match(service, /export function clientAddressFor\(/);

    for (const relative of [
      "src/app/book/actions/hold.ts",
      "src/app/book/actions/pay.ts",
      "src/app/book/actions/resume.ts",
      "src/app/dashboard/actions/guard.ts",
    ]) {
      const source = readSource(relative);

      assert.match(
        source,
        /import \{[\s\S]*?rateLimitKeyFor[\s\S]*?takeRequest[\s\S]*?\} from "@\/proxy";/,
        `${relative} does not import the bucket from the proxy`,
      );
      assert.match(
        source,
        /await takeRequest\(\s*rateLimitKeyFor\(await headers\(\)/,
      );
    }

    assert.deepEqual(callers().sort(), [
      "src/app/book/actions/hold.ts",
      "src/app/book/actions/pay.ts",
      "src/app/book/actions/resume.ts",
      "src/app/dashboard/actions/guard.ts",
    ]);
  });

  it("keeps zero in-memory rate-limit Maps in src/ now that PostgreSQL backs the store", () => {
    const maps = sourcesInSrc()
      .filter((file) => /new Map[<(]/.test(stripComments(readSource(file))))
      .map(repoRelative);

    assert.deepEqual(
      maps.filter(
        (relative) =>
          relative === "src/proxy.ts" ||
          /rate|limit|bucket|window/i.test(relative),
      ),
      [],
      "a rate-limit module still keeps an in-memory Map",
    );
  });

  it("keys the three write classes differently, so none spends another's budget", () => {
    assert.match(readSource("src/app/book/actions/hold.ts"), /"hold"\),/);
    assert.match(readSource("src/app/book/actions/pay.ts"), /"order"\),/);
    assert.match(
      readSource("src/app/dashboard/actions/guard.ts"),
      /"owner"\),\s*Date\.now\(\),\s*OWNER_RATE_LIMIT_MAX_REQUESTS/,
    );
  });

  it("exempts both webhook paths, and every route handler with them", () => {
    const webhooks = [
      "src/app/api/webhooks/razorpay",
      "src/app/api/webhooks/stripe",
    ];

    const handlers = sourcesUnder(join(ROOT, "src", "app"))
      .filter((file) => file.endsWith("route.ts"))
      .map(repoRelative);

    for (const relative of handlers) {
      assert.ok(
        !callers().includes(relative),
        `${relative} counts against the limiter`,
      );
      assert.ok(
        !readSource(relative).includes("@/proxy"),
        `${relative} imports the proxy`,
      );
      assert.ok(
        !readSource(relative).includes("@/services/rate-limit"),
        `${relative} imports the rate-limit service`,
      );
    }

    assert.deepEqual(
      webhooks.filter((relative) => callers().includes(`${relative}/route.ts`)),
      [],
    );
  });
});

describe("what a customer is told when the budget runs out", () => {
  it("is a seventh notice with its own sentence, and the notice is in the booking vocabulary", () => {
    assert.equal(BOOK_NOTICES.length, 7);
    assert.ok(BOOK_NOTICES.includes("too_many_attempts"));

    const copy = noticeCopyFor("too_many_attempts");

    assert.ok(copy.title.length > 0);
    assert.ok(copy.description.length > 0);
  });

  it("shares no sentence with the six refusals that were already there", () => {
    const seventh = noticeCopyFor("too_many_attempts");
    const others = BOOK_NOTICES.filter(
      (notice) => notice !== "too_many_attempts",
    ).flatMap((notice) => [
      noticeCopyFor(notice).title,
      noticeCopyFor(notice).description,
    ]);

    assert.ok(!others.includes(seventh.title), seventh.title);
    assert.ok(!others.includes(seventh.description), seventh.description);

    const payments = [
      "timeout",
      "refused",
      "unavailable",
      "malformed",
      "duplicate",
      "not_configured",
    ].flatMap((notice) => [
      payNoticeCopyFor(notice).title,
      payNoticeCopyFor(notice).description,
    ]);

    assert.ok(!payments.includes(seventh.title));
    assert.ok(!payments.includes(seventh.description));
  });

  it("names a rate rather than a person, and claims nothing about the time", () => {
    const copy = noticeCopyFor("too_many_attempts");

    for (const sentence of [copy.title, copy.description]) {
      assert.ok(!/\byou\b|\byour\b/i.test(sentence), sentence);
      assert.ok(!/\d/.test(sentence), sentence);
      assert.ok(
        !/\b(invalid|illegal|malformed|error|incorrect|wrong|bad|failed|failure)\b/i.test(
          sentence,
        ),
        sentence,
      );
      assert.ok(
        !/\b(taken|somebody|another person|no longer free|is free)\b/i.test(
          sentence,
        ),
        sentence,
      );
    }
  });
});

describe("the two write paths, posted for real", () => {
  beforeEach(async () => {
    await resetRateLimits();
    await db.delete(schema.payments);
    await db.delete(schema.bookings);
  });

  async function postedTo(run) {
    const warnings = [];
    const reported = console.warn;

    console.warn = (...parts) => warnings.push(parts.join(" "));

    try {
      const { result: error } = await run();

      assert.ok(error !== null, "the action returned instead of redirecting");

      const digest = String(error.digest);

      assert.match(digest, /^NEXT_REDIRECT;/, digest);

      return { location: digest.split(";")[2], warnings };
    } finally {
      console.warn = reported;
    }
  }

  const holdForm = (token) => {
    const form = new FormData();

    form.set("serviceId", observed.haircut.id);
    form.set("holdToken", token);
    form.set("date", DATE);
    form.set("startsAt", STARTS_AT.toISOString());

    return form;
  };

  const payForm = (holdId) => {
    const form = new FormData();

    form.set("holdId", holdId);
    form.set("serviceId", observed.haircut.id);
    form.set("date", DATE);

    for (const field of PAY_FIELDS) {
      form.set(field.name, "call me");
    }

    return form;
  };

  it("sends the twenty-first hold request to the picker with the seventh notice", async () => {
    const token = randomUUID();
    const scope = { requestHeaders: headersFor(ONE) };
    const locations = [];

    for (let request = 0; request <= RATE_LIMIT_MAX_REQUESTS; request += 1) {
      const posted = await postedTo(() =>
        inActionScope(scope, () =>
          hold(holdForm(token)).then(
            () => null,
            (thrown) => thrown,
          ),
        ),
      );

      locations.push(posted.location);
    }

    assert.equal(locations.length, RATE_LIMIT_MAX_REQUESTS + 1);
    assert.equal(
      locations.at(-1),
      bookHref({ notice: "too_many_attempts" }),
      "the twenty-first request was not the limiter's",
    );
    assert.ok(
      locations
        .slice(0, RATE_LIMIT_MAX_REQUESTS)
        .every((location) => !location.includes("too_many_attempts")),
      locations.join(" | "),
    );
  });

  it("sends the twenty-first payment request back to the hold, in the limiter's own channel", async () => {
    const booking = await addBooking({
      serviceId: observed.haircut.id,
      startsAt: STARTS_AT,
      endsAt: ENDS_AT,
      status: "pending",
      holdExpiresAt: new Date(Date.now() + 600_000),
      customer: null,
    });
    const scope = {
      path: holdPath(booking.id),
      requestHeaders: headersFor(ONE),
    };
    let location = null;

    for (let request = 0; request <= RATE_LIMIT_MAX_REQUESTS; request += 1) {
      const posted = await postedTo(() =>
        inActionScope(scope, () =>
          pay(payForm(booking.id)).then(
            () => null,
            (thrown) => thrown,
          ),
        ),
      );

      location = posted.location;
    }

    assert.equal(location, holdHref(booking.id, { limited: true }));
    assert.match(location, /[?&]limited=1$/);
    assert.ok(!location.includes("pay="));
  });

  it("counts the two paths separately, so a customer who held a time can still pay for it", async () => {
    const token = randomUUID();
    const scope = { requestHeaders: headersFor(TWO) };

    for (let request = 0; request <= RATE_LIMIT_MAX_REQUESTS; request += 1) {
      await postedTo(() =>
        inActionScope(scope, () =>
          hold(holdForm(token)).then(
            () => null,
            (thrown) => thrown,
          ),
        ),
      );
    }

    const booking = await addBooking({
      serviceId: observed.haircut.id,
      startsAt: STARTS_AT,
      endsAt: ENDS_AT,
      status: "pending",
      holdExpiresAt: new Date(Date.now() + 600_000),
      customer: null,
    });

    const posted = await postedTo(() =>
      inActionScope({ ...scope, path: holdPath(booking.id) }, () =>
        pay(payForm(booking.id)).then(
          () => null,
          (thrown) => thrown,
        ),
      ),
    );

    assert.ok(
      !posted.location.includes("limited"),
      `${posted.location} was the limiter's`,
    );
  });

  it("counts a second address separately, end to end", async () => {
    const token = randomUUID();

    for (let request = 0; request <= RATE_LIMIT_MAX_REQUESTS; request += 1) {
      await postedTo(() =>
        inActionScope({ requestHeaders: headersFor(ONE) }, () =>
          hold(holdForm(token)).then(
            () => null,
            (thrown) => thrown,
          ),
        ),
      );
    }

    const other = await postedTo(() =>
      inActionScope({ requestHeaders: headersFor(TWO) }, () =>
        hold(holdForm(randomUUID())).then(
          () => null,
          (thrown) => thrown,
        ),
      ),
    );

    assert.ok(
      !other.location.includes("too_many_attempts"),
      `${other.location} refused a different address`,
    );
  });
});
