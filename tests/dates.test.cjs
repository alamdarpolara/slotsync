"use strict";

// Calendar strings, with no database and no harness: these helpers are pure, so nothing else is
// allowed to be needed to check them.

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const { addDays, weekdayOf } = require("@/lib/dates");

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

