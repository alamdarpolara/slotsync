CREATE TABLE "date_exceptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"date" date NOT NULL,
	"opens" time,
	"closes" time,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "date_exceptions_date_unique" UNIQUE("date"),
	CONSTRAINT "date_exceptions_both_or_neither" CHECK (("date_exceptions"."opens" IS NULL) = ("date_exceptions"."closes" IS NULL)),
	CONSTRAINT "date_exceptions_opens_before_closes" CHECK ("date_exceptions"."opens" IS NULL OR "date_exceptions"."opens" < "date_exceptions"."closes")
);
