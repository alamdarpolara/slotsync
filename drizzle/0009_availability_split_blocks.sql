-- Custom SQL migration file, put your code below! --> statement-breakpoint
-- date_exceptions gains split blocks: several rows per date, each a UTC instant range.
ALTER TABLE "date_exceptions" DROP CONSTRAINT "date_exceptions_date_unique";--> statement-breakpoint
ALTER TABLE "date_exceptions" DROP CONSTRAINT "date_exceptions_both_or_neither";--> statement-breakpoint
ALTER TABLE "date_exceptions" DROP CONSTRAINT "date_exceptions_opens_before_closes";--> statement-breakpoint
-- The checks must go before the columns: dropping opens would cascade them away silently.
ALTER TABLE "date_exceptions" DROP COLUMN "opens";--> statement-breakpoint
ALTER TABLE "date_exceptions" DROP COLUMN "closes";--> statement-breakpoint
ALTER TABLE "date_exceptions" ADD COLUMN "starts_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "date_exceptions" ADD COLUMN "ends_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "date_exceptions" ADD CONSTRAINT "date_exceptions_both_or_neither" CHECK (("date_exceptions"."starts_at" IS NULL) = ("date_exceptions"."ends_at" IS NULL));--> statement-breakpoint
ALTER TABLE "date_exceptions" ADD CONSTRAINT "date_exceptions_ends_after_starts" CHECK ("date_exceptions"."starts_at" IS NULL OR "date_exceptions"."ends_at" > "date_exceptions"."starts_at");--> statement-breakpoint
CREATE INDEX "date_exceptions_date_idx" ON "date_exceptions" USING btree ("date");--> statement-breakpoint
CREATE UNIQUE INDEX "date_exceptions_one_closed_per_date" ON "date_exceptions" USING btree ("date") WHERE "starts_at" IS NULL AND "ends_at" IS NULL;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "buffer_minutes" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "services" ADD CONSTRAINT "services_buffer_minutes_non_negative" CHECK ("services"."buffer_minutes" >= 0);--> statement-breakpoint
-- Hand-written because Drizzle cannot model EXCLUDE. A null range conflicts with nothing, so the
-- partial unique index above is what keeps a second closed row off the same date.
ALTER TABLE "date_exceptions" ADD CONSTRAINT "date_exceptions_no_overlap"
  EXCLUDE USING gist (tstzrange("starts_at", "ends_at", '[)') WITH &&)
  WHERE ("starts_at" IS NOT NULL);
