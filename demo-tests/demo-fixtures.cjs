"use strict";

/**
 * Comprehensive screenshot-ready demo dataset importer for SlotSync.
 *
 * Populates every table, status, edge case, chart series, and GitHub calendar
 * color state relative to the current date in the studio timezone, leaving the
 * database ready for manual inspection and README screenshots.
 */

const { sql } = require("drizzle-orm");

require("../tests/support/load-typescript.cjs").install();

const { getDb } = require("@/db");
const { ensureSchemaMigrated } = require("@/db/auto-migrate");
