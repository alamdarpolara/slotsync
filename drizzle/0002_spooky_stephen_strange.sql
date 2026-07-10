CREATE TABLE "weekly_hours" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"weekday" smallint NOT NULL,
	"opens" time NOT NULL,
	"closes" time NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "weekly_hours_weekday_range" CHECK ("weekly_hours"."weekday" >= 0 AND "weekly_hours"."weekday" <= 6),
	CONSTRAINT "weekly_hours_opens_before_closes" CHECK ("weekly_hours"."opens" < "weekly_hours"."closes")
);
--> statement-breakpoint
CREATE INDEX "weekly_hours_weekday_idx" ON "weekly_hours" USING btree ("weekday");