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
const {
  bookings,
  businessSettings,
  dateExceptions,
  payments,
  rateLimitBuckets,
  reminders,
  services,
  webhookEvents,
  weeklyHours,
} = require("@/db/schema");
const { addDays, weekdayOf } = require("@/lib/dates");
const { shiftByMinutes } = require("@/lib/ranges");
const { localToUtc, todayIn } = require("@/services/time");

const STUDIO_TIMEZONE = "Asia/Kolkata";
const CURRENCY = "INR";
const PROVIDER = "razorpay";

function localInstant(dateIso, wallClock24) {
  const resolved = localToUtc(STUDIO_TIMEZONE, dateIso, wallClock24);
  if (resolved.status === "missing") {
    throw new Error(
      `Unexpected missing local wall-clock instant: ${dateIso} ${wallClock24}`,
    );
  }
  return resolved.instant;
}

async function clearExistingData(db) {
  await db.execute(sql`
    TRUNCATE TABLE
      ${webhookEvents},
      ${reminders},
      ${payments},
      ${bookings},
      ${dateExceptions},
      ${weeklyHours},
      ${services},
      ${rateLimitBuckets},
      ${businessSettings}
    RESTART IDENTITY CASCADE
  `);
}

async function seedComprehensiveDemoData(options = {}) {
  await ensureSchemaMigrated();
  const db = getDb();
  const now = options.now ?? new Date();
  const today = todayIn(STUDIO_TIMEZONE, now);

  await clearExistingData(db);

  // 1. Business Settings (Required + Optional settings populated)
