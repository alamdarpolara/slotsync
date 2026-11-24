CREATE TYPE "public"."payment_region" AS ENUM('india', 'worldwide');--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN "payment_region" "payment_region";--> statement-breakpoint
UPDATE "business_settings" SET "payment_region" = CASE WHEN EXISTS (SELECT 1 FROM "services") AND NOT EXISTS (SELECT 1 FROM "services" WHERE upper(btrim("currency")) <> 'INR') THEN 'india'::"payment_region" ELSE 'worldwide'::"payment_region" END;--> statement-breakpoint
ALTER TABLE "business_settings" ALTER COLUMN "payment_region" SET DEFAULT 'worldwide';--> statement-breakpoint
ALTER TABLE "business_settings" ALTER COLUMN "payment_region" SET NOT NULL;
