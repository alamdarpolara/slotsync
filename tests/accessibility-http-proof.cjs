"use strict";

// Acceptance probe for a running `npm run start` server. Run with `node tests/accessibility-http-proof.cjs http://localhost:3000`.
const assert = require("node:assert/strict");
require("./support/load-typescript.cjs").install();
const {
  assertKeyboardControls,
  assertNonTextPairs,
  assertTextPairs,
  builtCss,
} = require("./support/accessibility-visual.cjs");
const {
  addBooking,
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");
