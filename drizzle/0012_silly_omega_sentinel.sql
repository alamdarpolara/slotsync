ALTER TABLE "payments" DROP CONSTRAINT "payments_provider_reference_unique";--> statement-breakpoint
ALTER TABLE "payments" ALTER COLUMN "provider_payment_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "provider_order_id" text NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "refund_required" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "webhook_events" ADD COLUMN "outcome" text NOT NULL;--> statement-breakpoint
ALTER TABLE "webhook_events" ADD COLUMN "refusal" text;--> statement-breakpoint
ALTER TABLE "webhook_events" ADD COLUMN "booking_id" uuid;--> statement-breakpoint
ALTER TABLE "webhook_events" ADD CONSTRAINT "webhook_events_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payments_provider_reference_unique" ON "payments" USING btree ("provider","provider_payment_id") WHERE "payments"."provider_payment_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "payments_booking_live_unique" ON "payments" USING btree ("booking_id") WHERE "payments"."status" <> 'failed';--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_provider_order_unique" UNIQUE("provider","provider_order_id");--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_refund_only_when_captured" CHECK ("payments"."refund_required" = false OR "payments"."status" = 'captured');