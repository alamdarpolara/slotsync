"use strict";

// The timezone boundary, with no database and no harness: these are pure functions over Intl, and
// the point of the file is that the answer depends on the timezone asked about and the instant
// given, never on the timezone the process happens to be running in.

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const { todayIn, zoneLabelFor } = require("@/services/time");

const NEW_YORK = "America/New_York";
const KOLKATA = "Asia/Kolkata";
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;
