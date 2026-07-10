"use strict";

const assert = require("node:assert/strict");
const { after, beforeEach, describe, it } = require("node:test");

const { renderedMarkup } = require("./support/render-markup.cjs");

require("./support/load-typescript.cjs").install();

const {
  addService,
  availabilityActions,
  close,
  emptyEveryTable,
  resetRateLimits,
  settingsActions,
  signInAs,
} = require("./support/harness.cjs");
