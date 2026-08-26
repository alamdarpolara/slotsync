import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { bookings } from "./bookings";
import { id, timestamps } from "./helpers";

// The two channels this product sends on; one reminder row per booking and channel.
export const reminderType = pgEnum("reminder_type", ["email", "whatsapp"]);

export const reminders = pgTable(
  "reminders",
  {
    id: id(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id),
    type: reminderType("type").notNull(),
    scheduledAt: timestamp("scheduled_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true, mode: "date" }),
    claimedAt: timestamp("claimed_at", { withTimezone: true, mode: "date" }),
    attempts: integer("attempts").notNull().default(0),
    providerMessageId: text("provider_message_id"),
    failedAt: timestamp("failed_at", { withTimezone: true, mode: "date" }),
    failureCode: text("failure_code"),
    ...timestamps(),
  },
  (table) => [
    // The same reminder can never be scheduled, or sent, twice.
    unique("reminders_booking_type_unique").on(table.bookingId, table.type),
    index("reminders_due_idx")
      .on(table.scheduledAt)
      .where(sql`${table.sentAt} IS NULL AND ${table.failedAt} IS NULL`),
    check("reminders_attempts_nonnegative", sql`${table.attempts} >= 0`),
    check(
      "reminders_outcome_invariant",
      sql`((${table.sentAt} IS NULL) = (${table.providerMessageId} IS NULL)) AND NOT (${table.sentAt} IS NOT NULL AND ${table.failedAt} IS NOT NULL) AND (${table.failedAt} IS NULL OR ${table.failureCode} IS NOT NULL) AND (${table.claimedAt} IS NULL OR (${table.sentAt} IS NULL AND ${table.failedAt} IS NULL))`,
    ),
  ],
);
