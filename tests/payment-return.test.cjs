"use strict";

// The return URL is not evidence: render the same row under different query strings and read the
// streamed page a customer actually receives.

const assert = require("node:assert/strict");
const { after, beforeEach, describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();
const { renderedMarkup, tagsOf } = require("./support/render-markup.cjs");
const {
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");
