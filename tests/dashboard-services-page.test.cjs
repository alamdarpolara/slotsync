"use strict";

const assert = require("node:assert/strict");
const { after, before, beforeEach, describe, it } = require("node:test");

// Load render-markup first so request-scope installs Next's AsyncLocalStorage baseline first.
const {
  attributeOf,
  renderedMarkup,
  tagsOf,
} = require("./support/render-markup.cjs");
const { inActionScope } = require("./support/request-scope.cjs");

require("./support/load-typescript.cjs").install();

const {
  OWNER_AREA_PATH,
  catalogueService,
  clearRevalidated,
  close,
  db,
  emptyEveryTable,
  resetRateLimits,
  revalidated,
  schema,
  seedBusiness,
  serviceActions,
  signInAs,
} = require("./support/harness.cjs");
