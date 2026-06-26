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
const { checkDatabaseReadiness } = require("@/db/preflight");
const { getSettings } = require("@/db/queries/settings");
const { readOwnerBookings } = require("@/services/bookings");

const ROOT = join(__dirname, "..");

const DROP_0020_COLUMNS_SQL = `
  ALTER TABLE "business_settings"
    DROP CONSTRAINT IF EXISTS "business_settings_default_clock_format_valid",
    DROP CONSTRAINT IF EXISTS "business_settings_min_notice_range",
    DROP CONSTRAINT IF EXISTS "business_settings_max_horizon_range",
    DROP COLUMN IF EXISTS "business_tagline",
    DROP COLUMN IF EXISTS "contact_email",
    DROP COLUMN IF EXISTS "contact_phone",
    DROP COLUMN IF EXISTS "studio_location_text",
    DROP COLUMN IF EXISTS "booking_banner_text",
    DROP COLUMN IF EXISTS "studio_closed",
    DROP COLUMN IF EXISTS "studio_closure_message",
    DROP COLUMN IF EXISTS "default_clock_format",
    DROP COLUMN IF EXISTS "min_booking_notice_minutes",
    DROP COLUMN IF EXISTS "max_booking_horizon_days",
    DROP COLUMN IF EXISTS "show_booking_insights",
    DROP COLUMN IF EXISTS "show_visitor_timezone_toggle",
    DROP COLUMN IF EXISTS "email_reminders_enabled",
    DROP COLUMN IF EXISTS "whatsapp_reminders_enabled",
    DROP COLUMN IF EXISTS "cancellation_policy_text";
`;

after(async () => {
  await emptyEveryTable();
  await close();
});

describe("automatic schema migration & undefined-column self-healing", () => {
  beforeEach(async () => {
    await emptyEveryTable();
    signInAs("owner");
  });

  it("detects missing columns in checkDatabaseReadiness and self-heals getSettings / readOwnerBookings on 42703", async () => {
    await seedBusiness("Asia/Kolkata", 30);

    // Simulate a local database that applied 0000..0019 before pulling 0020_expanded_business_settings.sql.
    await db.execute(sql.raw(DROP_0020_COLUMNS_SQL));
    await db.execute(
      sql`DELETE FROM drizzle.__drizzle_migrations WHERE created_at >= 1795963200000`,
    );

    const unready = await checkDatabaseReadiness();
    assert.equal(unready.ready, false);
    assert.match(unready.sentence, /missing 15 schema columns/);
    assert.match(unready.sentence, /business_settings\.booking_banner_text/);
    assert.match(unready.sentence, /business_settings\.business_tagline/);
    assert.match(unready.sentence, /npm run db:migrate/);

    // Calling readOwnerBookings() hits readBusinessContext() -> getSettings() without throwing 42703.
    const schedule = await readOwnerBookings(
      {},
      { now: new Date("2027-06-15T09:00:00.000Z") },
    );
    assert.equal(schedule.state, "ready");
    assert.equal(schedule.business.name, "Acceptance Studio");
    assert.equal(schedule.business.timezone, "Asia/Kolkata");

    const healedRow = await getSettings();
    assert.ok(healedRow);
    assert.equal(healedRow.businessName, "Acceptance Studio");
    assert.equal(healedRow.businessTagline, "");
    assert.equal(healedRow.studioClosed, false);
    assert.equal(healedRow.studioClosureMessage, "");
    assert.equal(healedRow.studioLocationText, "");
    assert.equal(healedRow.bookingBannerText, "");
    assert.equal(healedRow.defaultClockFormat, "24h");
    assert.equal(healedRow.minBookingNoticeMinutes, 0);
    assert.equal(healedRow.maxBookingHorizonDays, 90);
    assert.equal(healedRow.showBookingInsights, true);
    assert.equal(healedRow.emailRemindersEnabled, true);

    const readyAgain = await checkDatabaseReadiness();
    assert.deepEqual(readyAgain, { ready: true });
  });

  it("reconciles missing columns even when drizzle.__drizzle_migrations drifted and applies pending migrations via predev", async () => {
    await seedBusiness("Asia/Kolkata", 30);

    // Case A: journal claims 0020 is applied, but columns were dropped or drifted locally.
    await db.execute(sql.raw(DROP_0020_COLUMNS_SQL));
    const healed = await getSettings();
    assert.ok(healed);
    assert.equal(healed.businessName, "Acceptance Studio");
    assert.equal(healed.maxBookingHorizonDays, 90);
    assert.deepEqual(await checkDatabaseReadiness(), { ready: true });

    // Case B: predev script (scripts/migrate-dev.mjs) applies unapplied migrations with exit code 0.
    await db.execute(sql.raw(DROP_0020_COLUMNS_SQL));
    await db.execute(
      sql`DELETE FROM drizzle.__drizzle_migrations WHERE created_at >= 1795963200000`,
    );

    const predevRun = spawnSync(
      process.execPath,
      ["--env-file-if-exists=.env", "scripts/migrate-dev.mjs"],
      {
        cwd: ROOT,
        env: process.env,
        encoding: "utf8",
      },
    );
    assert.equal(predevRun.status, 0, predevRun.stderr);
    assert.deepEqual(await checkDatabaseReadiness(), { ready: true });
  });
});
