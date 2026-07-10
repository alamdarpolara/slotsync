CREATE TABLE "business_settings" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"business_name" text NOT NULL,
	"timezone" text NOT NULL,
	"slot_interval_minutes" integer NOT NULL,
	"hold_minutes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_settings_slot_interval_minutes_sane" CHECK ("business_settings"."slot_interval_minutes" > 0 AND "business_settings"."slot_interval_minutes" <= 1440),
	CONSTRAINT "business_settings_hold_minutes_positive" CHECK ("business_settings"."hold_minutes" > 0)
);
