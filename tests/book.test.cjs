"use strict";

// The public link, assembled and parsed with no database and no harness: both modules are pure, and
// the point of the cases is that every way a link can be wrong comes back as an answer rather than as
// a throw, and that a link this file builds reads back as the values it was built from.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const { readBookQuery } = require("@/validation/book");
const {
  ROOT,
  readSource,
  repoRelative,
  sourcesInSrc,
} = require("./support/sources.cjs");
