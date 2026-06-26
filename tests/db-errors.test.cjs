"use strict";

// Write errors, translated. Every case here drives a real insert and lets the database refuse it,
// because a fabricated error object would only prove that the classifier recognises the shape the test
// gave it. What is checked is the split this module holds: a refusal by a rule the database owns comes
// back as a DbConflictError naming the constraint and the SQLSTATE, and anything else comes back
// unchanged, so a genuine fault stays loud instead of being dressed as a field error.

const assert = require("node:assert/strict");
const { after, before, describe, it } = require("node:test");

const { eq } = require("drizzle-orm");

const {
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");
