"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { mkdtempSync, readdirSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { after, before, beforeEach, describe, it } = require("node:test");
const { sql } = require("drizzle-orm");

require("./support/load-typescript.cjs").install();

const { REMINDER_ENV_KEYS } = require("@/config/env");
const { PROVIDER_REQUEST_TIMEOUT_MS } = require("@/config/payments");
const {
  EMAIL_REMINDER_ENVIRONMENT_VARIABLES,
  REMINDER_CLAIM_LEASE_SECONDS,
  REMINDER_ENVIRONMENT_VARIABLES,
  REMINDER_LEAD_MINUTES,
  REMINDER_MAX_ATTEMPTS,
  REMINDER_MIN_LEAD_MINUTES,
  REMINDER_SWEEP_BATCH_LIMIT,
  RESEND_API_URL,
  WHATSAPP_ENVIRONMENT_VARIABLES,
  WHATSAPP_GRAPH_API_VERSION,
  WHATSAPP_GRAPH_BASE_URL,
} = require("@/config/reminders");
