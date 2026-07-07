"use strict";

// Money and durations as text, with no database and no harness: the module takes values and a
// locale, so every expectation here is pinned to a locale rather than to the machine's ICU data.

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const {
  formatDate,
  formatDuration,
  formatPrice,
  formatStoredPrice,
  formatZoneLabel,
  isKnownCurrency,
} = require("@/lib/format");
