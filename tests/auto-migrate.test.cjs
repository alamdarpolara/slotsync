"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { join } = require("node:path");
const { after, beforeEach, describe, it } = require("node:test");

const { sql } = require("drizzle-orm");

require("./support/load-typescript.cjs").install();

const {
  close,
  db,
  emptyEveryTable,
  seedBusiness,
  signInAs,
} = require("./support/harness.cjs");
