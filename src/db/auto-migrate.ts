import { existsSync } from "node:fs";
import path from "node:path";

import { DrizzleQueryError } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";

import { INDIA_REGION_CURRENCY } from "@/config/booking";
import { getDb, getPool } from "@/db";
import { logger } from "@/lib/logger";

// Dedicated session-level advisory lock key so concurrent Next.js requests never race DDL.
const AUTO_MIGRATE_ADVISORY_LOCK_KEY = 884_201;

// PostgreSQL SQLSTATEs for missing columns (42703) or missing relations (42P01) when code is ahead of DB.
const UNDEFINED_SCHEMA_SQLSTATES = new Set(["42703", "42P01"]);

// PostgreSQL SQLSTATEs emitted when an earlier `drizzle-kit push` created objects without recording journal rows.
const DUPLICATE_SCHEMA_SQLSTATES = new Set(["42701", "42710", "42P07"]);

let inFlightMigration: Promise<{ migrated: boolean }> | null = null;

function extractSqlState(error: unknown): string | undefined {
  const cause = error instanceof DrizzleQueryError ? error.cause : error;
  const code = (cause as { code?: unknown } | undefined)?.code;
  return typeof code === "string" ? code : undefined;
}

export function isUndefinedSchemaError(error: unknown): boolean {
  const code = extractSqlState(error);
  return code !== undefined && UNDEFINED_SCHEMA_SQLSTATES.has(code);
}

// Idempotent reconciliation for columns/constraints added in recent migrations (0018–0020) so local
// databases that mixed `db:push` and `db:migrate` still converge cleanly without data loss.
const IDEMPOTENT_SCHEMA_RECONCILIATION_SQL = `
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'payment_region') THEN
    CREATE TYPE "public"."payment_region" AS ENUM('india', 'worldwide');
  END IF;
END $$;

DO $$ BEGIN
  IF to_regclass('public.bookings') IS NOT NULL THEN
    ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "internal_notes" text;
  END IF;
END $$;

DO $$ BEGIN
  IF to_regclass('public.business_settings') IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'business_settings' AND column_name = 'payment_region'
    ) THEN
      ALTER TABLE "business_settings" ADD COLUMN "payment_region" "payment_region";
      UPDATE "business_settings"
      SET "payment_region" = CASE
        WHEN to_regclass('public.services') IS NOT NULL
          AND EXISTS (SELECT 1 FROM "services")
          AND NOT EXISTS (SELECT 1 FROM "services" WHERE upper(btrim("currency")) <> '${INDIA_REGION_CURRENCY}')
        THEN 'india'::"payment_region"
        ELSE 'worldwide'::"payment_region"
      END;
      ALTER TABLE "business_settings" ALTER COLUMN "payment_region" SET DEFAULT 'worldwide';
      ALTER TABLE "business_settings" ALTER COLUMN "payment_region" SET NOT NULL;
    END IF;

    ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "business_tagline" text DEFAULT '' NOT NULL;
    ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "contact_email" text DEFAULT '' NOT NULL;
    ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "contact_phone" text DEFAULT '' NOT NULL;
    ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "default_clock_format" text DEFAULT '24h' NOT NULL;
    ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "min_booking_notice_minutes" integer DEFAULT 0 NOT NULL;
    ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "max_booking_horizon_days" integer DEFAULT 90 NOT NULL;
    ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "show_booking_insights" boolean DEFAULT true NOT NULL;
    ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "show_visitor_timezone_toggle" boolean DEFAULT true NOT NULL;
    ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "email_reminders_enabled" boolean DEFAULT true NOT NULL;
    ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "whatsapp_reminders_enabled" boolean DEFAULT true NOT NULL;
    ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "cancellation_policy_text" text DEFAULT '' NOT NULL;
    ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "studio_closed" boolean DEFAULT false NOT NULL;
    ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "studio_closure_message" text DEFAULT '' NOT NULL;
    ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "studio_location_text" text DEFAULT '' NOT NULL;
    ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "booking_banner_text" text DEFAULT '' NOT NULL;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_settings_default_clock_format_valid') THEN
      ALTER TABLE "business_settings" ADD CONSTRAINT "business_settings_default_clock_format_valid"
        CHECK ("business_settings"."default_clock_format" IN ('24h', '12h'));
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_settings_min_notice_range') THEN
      ALTER TABLE "business_settings" ADD CONSTRAINT "business_settings_min_notice_range"
        CHECK ("business_settings"."min_booking_notice_minutes" >= 0 AND "business_settings"."min_booking_notice_minutes" <= 10080);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_settings_max_horizon_range') THEN
      ALTER TABLE "business_settings" ADD CONSTRAINT "business_settings_max_horizon_range"
        CHECK ("business_settings"."max_booking_horizon_days" >= 7 AND "business_settings"."max_booking_horizon_days" <= 365);
    END IF;
  END IF;
END $$;
`;

async function runLockedMigration(): Promise<{ migrated: boolean }> {
  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query("SELECT pg_advisory_lock($1)", [
      AUTO_MIGRATE_ADVISORY_LOCK_KEY,
    ]);

    try {
      const migrationsFolder = path.join(process.cwd(), "drizzle");
      const journalPath = path.join(migrationsFolder, "meta", "_journal.json");

      if (existsSync(journalPath)) {
        try {
          await migrate(getDb(), { migrationsFolder });
        } catch (migrationError) {
          const code = extractSqlState(migrationError);
          if (code === undefined || !DUPLICATE_SCHEMA_SQLSTATES.has(code)) {
            throw migrationError;
          }
          logger.warn("db.auto_migrate.journal_drift_reconciling", {
            sqlState: code,
          });
        }
      }

      await client.query(IDEMPOTENT_SCHEMA_RECONCILIATION_SQL);
      logger.info("db.auto_migrate.completed", {});
      return { migrated: true };
    } finally {
      await client
        .query("SELECT pg_advisory_unlock($1)", [
          AUTO_MIGRATE_ADVISORY_LOCK_KEY,
        ])
        .catch(() => undefined);
    }
  } finally {
    client.release();
  }
}

export async function ensureSchemaMigrated(): Promise<{ migrated: boolean }> {
  if (inFlightMigration !== null) {
    return inFlightMigration;
  }

  inFlightMigration = runLockedMigration().finally(() => {
    inFlightMigration = null;
  });

  return inFlightMigration;
}
