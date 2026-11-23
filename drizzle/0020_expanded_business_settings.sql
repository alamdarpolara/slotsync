ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "business_tagline" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "contact_email" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "contact_phone" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "default_clock_format" text DEFAULT '24h' NOT NULL;--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "min_booking_notice_minutes" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "max_booking_horizon_days" integer DEFAULT 90 NOT NULL;--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "show_booking_insights" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "show_visitor_timezone_toggle" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "email_reminders_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "whatsapp_reminders_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "cancellation_policy_text" text DEFAULT '' NOT NULL;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_settings_default_clock_format_valid') THEN
    ALTER TABLE "business_settings" ADD CONSTRAINT "business_settings_default_clock_format_valid" CHECK ("business_settings"."default_clock_format" IN ('24h', '12h'));
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_settings_min_notice_range') THEN
    ALTER TABLE "business_settings" ADD CONSTRAINT "business_settings_min_notice_range" CHECK ("business_settings"."min_booking_notice_minutes" >= 0 AND "business_settings"."min_booking_notice_minutes" <= 10080);
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_settings_max_horizon_range') THEN
    ALTER TABLE "business_settings" ADD CONSTRAINT "business_settings_max_horizon_range" CHECK ("business_settings"."max_booking_horizon_days" >= 7 AND "business_settings"."max_booking_horizon_days" <= 365);
  END IF;
END $$;
