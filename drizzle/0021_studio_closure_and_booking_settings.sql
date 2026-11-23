ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "studio_closed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "studio_closure_message" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "studio_location_text" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN IF NOT EXISTS "booking_banner_text" text DEFAULT '' NOT NULL;
