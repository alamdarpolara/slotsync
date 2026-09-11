ALTER TABLE "bookings" ALTER COLUMN "customer_name" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ALTER COLUMN "customer_email" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ALTER COLUMN "customer_phone" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_confirmed_has_customer" CHECK (("bookings"."status" <> 'confirmed') OR (
        "bookings"."customer_name" IS NOT NULL AND
        "bookings"."customer_email" IS NOT NULL AND
        "bookings"."customer_phone" IS NOT NULL
      ));