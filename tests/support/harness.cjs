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
