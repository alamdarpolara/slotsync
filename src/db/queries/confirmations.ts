import { and, eq, sql } from "drizzle-orm";

import { getDb, type DbExecutor } from "@/db";
import { classifyWriteError } from "@/db/errors";
import { bookings, payments, webhookEvents } from "@/db/schema";

export type WebhookEventInput = {
  provider: (typeof payments.$inferSelect)["provider"];
  eventId: string;
  eventType: string;
};

export type ConfirmationEvent = WebhookEventInput & {
  orderId: string;
  paymentId: string;
  amount: number;
  currency: string;
};
