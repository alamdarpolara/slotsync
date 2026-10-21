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

