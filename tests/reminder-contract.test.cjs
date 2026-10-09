"use strict";

const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const {
  createFakeEmailProvider,
  createFakeReminderChannel,
} = require("@/services/reminders/fake");
const { isRetryableReminderFailure } = require("@/services/reminders/provider");

const ROOT = join(__dirname, "..");
