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
