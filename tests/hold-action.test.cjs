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
