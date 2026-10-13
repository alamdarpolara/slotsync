DROP INDEX "reminders_due_idx";--> statement-breakpoint
ALTER TABLE "reminders" ADD COLUMN "claimed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reminders" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "reminders" ADD COLUMN "provider_message_id" text;--> statement-breakpoint
ALTER TABLE "reminders" ADD COLUMN "failed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reminders" ADD COLUMN "failure_code" text;--> statement-breakpoint
CREATE INDEX "reminders_due_idx" ON "reminders" USING btree ("scheduled_at") WHERE "reminders"."sent_at" IS NULL AND "reminders"."failed_at" IS NULL;--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_attempts_nonnegative" CHECK ("reminders"."attempts" >= 0);--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_outcome_invariant" CHECK ((("reminders"."sent_at" IS NULL) = ("reminders"."provider_message_id" IS NULL)) AND NOT ("reminders"."sent_at" IS NOT NULL AND "reminders"."failed_at" IS NOT NULL) AND ("reminders"."failed_at" IS NULL OR "reminders"."failure_code" IS NOT NULL) AND ("reminders"."claimed_at" IS NULL OR ("reminders"."sent_at" IS NULL AND "reminders"."failed_at" IS NULL)));