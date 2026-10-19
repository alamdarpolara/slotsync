CREATE TABLE "rate_limit_buckets" (
	"key" text PRIMARY KEY NOT NULL,
	"window_started_at" timestamp with time zone NOT NULL,
	"count" integer NOT NULL,
	CONSTRAINT "rate_limit_buckets_count_positive" CHECK ("rate_limit_buckets"."count" >= 1)
);
--> statement-breakpoint
CREATE INDEX "rate_limit_buckets_window_started_idx" ON "rate_limit_buckets" USING btree ("window_started_at");