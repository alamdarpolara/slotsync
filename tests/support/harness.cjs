"use strict";

// The real modules under test, plus the only two stubs the suite needs. Everything else — Zod, the
// service rules, the query layer, the owner rule and PostgreSQL — is left exactly as it ships.

const Module = require("node:module");
const { before, beforeEach } = require("node:test");

// Installs Next's AsyncLocalStorage baseline before any server module loads.
const { hasActionScope, inActionScope } = require("./request-scope.cjs");

require("./load-typescript.cjs").install();

const {
  checkDatabaseReadiness,
  describeConnectionProblem,
} = require("@/db/preflight");

// One sentence and a non-zero exit, rather than a stack trace for every case in every file.
function failFast(sentence) {
  process.stderr.write(`database: ${sentence}\n`);
  process.exit(1);
}

// Ahead of any require that reads the validated env, whose error lists every missing variable at
// once — including the Clerk keys this suite stubs out and never needs.
const connectionProblem = describeConnectionProblem();

if (connectionProblem !== undefined) {
  failFast(connectionProblem);
}

// Registered before any test file's own hook, so an unreachable or unmigrated database is reported
// once instead of failing every case with the same missing relation.
before(async () => {
  const readiness = await checkDatabaseReadiness();

  if (!readiness.ready) {
    failFast(readiness.sentence);
  }
});

const { redirect } = require("next/navigation");

const { env } = require("@/config/env");
const { getDb } = require("@/db");
const availabilityQueries = require("@/db/queries/availability");
const schema = require("@/db/schema");
const availabilityService = require("@/services/availability");
const bookingsService = require("@/services/bookings");
const catalogueService = require("@/services/services");
const time = require("@/services/time");
const validation = require("@/validation");

const db = getDb();
const caller = { mode: "owner" };
const revalidated = [];
const intercepts = new Map();

const STRANGER_EMAIL = "stranger@example.com";
const OWNER_AREA_PATH = "/dashboard";

function account(email, id) {
  return {
    id,
    emailAddresses: [{ id: "email_acceptance", emailAddress: email }],
    primaryEmailAddressId: "email_acceptance",
  };
}

function currentUserId() {
  return caller.mode === "owner" ? "user_owner" : "user_stranger";
}

function currentAccount() {
  return account(
    caller.mode === "owner" ? env.OWNER_EMAIL : STRANGER_EMAIL,
    currentUserId(),
  );
}

// Clerk 7 hangs protect off the auth function itself, which is how requireOwner calls it.
const auth = async () => ({ userId: currentUserId() });

auth.protect = async () => {
  if (caller.mode === "signed-out") {
    // The genuine Next control-flow error, not a lookalike: an action must let it propagate.
    redirect("/sign-in");
  }

  return { userId: currentUserId() };
};

const stubs = new Map([
  // Standing in for a signed-in stranger. Creating a real second Clerk user is not permitted.
  //
  // `clerkMiddleware` is here because `src/proxy.ts` calls it at module scope, and the two write paths
  // import the rate-limit bucket from that file rather than copying it. Nothing in the suite is testing
  // Clerk's middleware, so the stub answers with the shape Next asks a proxy for — a function — and the
  // bucket beside it loads for real, which is the point: a case that imported a copy of the limiter
  // would be testing the copy.
  [
    "@clerk/nextjs/server",
    {
      auth,
      currentUser: async () => currentAccount(),
      clerkMiddleware: () => () => {},
    },
  ],
  // revalidatePath throws "Invariant: static generation store missing" outside a request scope.
  [
    "next/cache",
    {
      revalidatePath(path) {
        revalidated.push(path);
      },
    },
  ],
]);

const load = Module._load;

Module._load = function (request, ...rest) {
  if (stubs.has(request)) {
    intercepts.set(request, (intercepts.get(request) ?? 0) + 1);

    return stubs.get(request);
  }

  return load.call(this, request, ...rest);
};

// The rate-limit bucket, required for the same reason the actions require it: it is exported from
// `src/proxy.ts` and imported rather than copied, so the suite and the two write paths are counting in
// one map. Resetting it per case is what keeps that shared map from turning one file's counts into
// another file's failure — the budget is twenty requests per key per ten minutes, and an action suite
// that posts thirty times would otherwise spend a budget it was never testing.
const { resetRateLimits } = require("@/proxy");

beforeEach(async () => {
  await resetRateLimits();
});

// requireOwner binds Clerk when its own module is first evaluated, so this follows the stubs above.
const ownerService = require("@/services/owner");

// Run direct harness action calls inside Next's action request store without adding a module stub,
// while preserving any outer inActionScope that supplied custom requestHeaders.
function wrapActionModule(actions) {
  return Object.fromEntries(
    Object.entries(actions).map(([name, fn]) => [
      name,
      typeof fn === "function"
        ? async (...args) => {
            if (hasActionScope()) {
              return fn(...args);
            }

            const { result } = await inActionScope(
              { path: OWNER_AREA_PATH },
              () => fn(...args),
            );

            return result;
          }
        : fn,
    ]),
  );
}

const availabilityActions = wrapActionModule(
  require("@/app/dashboard/actions/availability"),
);
const bookingActions = wrapActionModule(
  require("@/app/dashboard/actions/bookings"),
);
const serviceActions = wrapActionModule(
  require("@/app/dashboard/actions/services"),
);
const settingsActions = wrapActionModule(
  require("@/app/dashboard/actions/settings"),
);

// Referencing tables first: payments and reminders point at bookings, and bookings at services.
const TABLES = [
  schema.rateLimitBuckets,
  schema.payments,
  schema.reminders,
  schema.webhookEvents,
  schema.bookings,
  schema.businessSettings,
  schema.weeklyHours,
  schema.dateExceptions,
  schema.services,
];

async function counts() {
  const [weekly, exceptions, services, settings, bookings] = await Promise.all(
    [
      schema.weeklyHours,
      schema.dateExceptions,
      schema.services,
      schema.businessSettings,
      schema.bookings,
    ].map((table) => db.select().from(table)),
  );

  return {
    weekly: weekly.length,
    exceptions: exceptions.length,
    services: services.length,
    settings: settings.length,
    bookings: bookings.length,
  };
}

async function emptyEveryTable() {
  for (const table of TABLES) {
    await db.delete(table);
  }
}

async function seedBusiness(timezone, slotIntervalMinutes = 30) {
  const [row] = await db
    .insert(schema.businessSettings)
    .values({
      businessName: "Acceptance Studio",
      timezone,
      slotIntervalMinutes,
      holdMinutes: 10,
    })
    .returning();

  return row;
}

// A direct insert, so a test can store a row the actions would refuse.
async function addService({
  name,
  durationMinutes,
  bufferMinutes = 0,
  price = 1000,
  currency = "INR",
  active = true,
}) {
  const [row] = await db
    .insert(schema.services)
    .values({
      name,
      durationMinutes,
      bufferMinutes,
      price,
      currency,
      active,
    })
    .returning();

  return row;
}

// The three details every existing call site gets, kept as the default because
// bookings_confirmed_has_customer refuses a confirmed row that lacks them and most of this suite's
// rows are confirmed. A hold the picker has just made has none of the three, and the pay step's whole
// business is the difference between the two, so a fixture has to be able to write either: pass
// `customer: null` for a row nobody has typed into yet, or one of these three for a row somebody has.
const DEFAULT_CUSTOMER = {
  name: "Acceptance Customer",
  email: "customer@example.com",
  phone: "0000000000",
};

// bookings_hold_invariant ties pending to an expiry, so the status decides that column.
async function addBooking({
  serviceId,
  startsAt,
  endsAt,
  status = "confirmed",
  holdExpiresAt,
  customer = DEFAULT_CUSTOMER,
}) {
  const [row] = await db
    .insert(schema.bookings)
    .values({
      serviceId,
      startsAt: new Date(startsAt),
      endsAt: new Date(endsAt),
      customerName: customer === null ? null : customer.name,
      customerEmail: customer === null ? null : customer.email,
      customerPhone: customer === null ? null : customer.phone,
      status,
      holdExpiresAt: status === "pending" ? new Date(holdExpiresAt) : null,
    })
    .returning();

  return row;
}

function signInAs(mode) {
  caller.mode = mode;
}

function clearRevalidated() {
  revalidated.length = 0;
}

async function close() {
  const client = db.session?.client;

  await client?.end?.();
}

module.exports = {
  OWNER_AREA_PATH,
  STRANGER_EMAIL,
  addBooking,
  addService,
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
  revalidated,
  resetRateLimits,
  schema,
  seedBusiness,
  serviceActions,
  settingsActions,
  signInAs,
  stubbedSpecifiers: [...stubs.keys()],
  time,
  validation,
};
