import { sql } from "drizzle-orm";
import {
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { bookings } from "./bookings";
import { id } from "./helpers";
import { paymentProvider } from "./payments";

// Event rows are immutable once processed, so there is no updated_at.
export const webhookEvents = pgTable(
  "webhook_events",
  {
    id: id(),
    provider: paymentProvider("provider").notNull(),
    providerEventId: text("provider_event_id").notNull(),
    eventType: text("event_type").notNull(),
    // What came of the delivery: `confirmed`, `refused` or `ignored`. Without this the only record of
    // a refusal is a log line, and "a mismatch records the event and refuses to confirm" is then true
    // only for as long as somebody keeps the log. Text rather than an enum for the same reason the
    // refund flag is a boolean: ALTER TYPE ... ADD VALUE cannot run inside the transaction block a
    // migration is applied in, and a fourth outcome should not need one.
    outcome: text("outcome").notNull(),
    // Why, when the outcome is `refused` — an amount that did not match, a currency that did not, a
    // booking that had already ended. Null for every other outcome, so a row either explains itself
    // or has nothing to explain.
    refusal: text("refusal"),
    // Which booking the delivery was about. Nullable because a verified event can arrive for an order
    // this application never made, and there is then nothing to point at: that is the `ignored`
    // outcome, and it creates no row in any table other than this one. A foreign key rather than a
    // JSON copy of the payload, because a Razorpay `payment.captured` body carries the customer's
    // email and contact and a card payment carries a name and a last four — storing the payload would
    // put PII in a table nothing redacts, and reading four facts out of it and discarding the rest
    // does not.
    bookingId: uuid("booking_id").references(() => bookings.id),
    processedAt: timestamp("processed_at", {
      withTimezone: true,
      mode: "date",
    }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    // Idempotency key: a verified handler inserts first and ignores replayed deliveries.
    unique("webhook_events_provider_event_unique").on(
      table.provider,
      table.providerEventId,
    ),
    index("webhook_events_unprocessed_idx")
      .on(table.createdAt)
      .where(sql`${table.processedAt} IS NULL`),
  ],
);

// `bookingId` is deliberately not indexed. The foreign key was approved as a column and nothing
// more, and a lookup by booking is a question the owner's view asks rather than one a webhook
// handler does: nothing on the confirmation path reads this table by booking, it reads it by
// (provider, provider_event_id), which the unique constraint above already covers. The table holds
// one row per delivery for one business, so the scan an index would avoid is not worth adding a
// seventh change to an approved migration for. If the owner's view of a payment ever asks "what did
// the provider tell us about this booking", that is the prompt that adds the index.
