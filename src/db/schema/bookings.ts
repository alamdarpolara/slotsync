import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { id, timestamps } from "./helpers";
import { services } from "./services";

export const bookingStatus = pgEnum("booking_status", [
  "pending",
  "confirmed",
  "expired",
  "cancelled",
]);

// Overlap exclusion lives in migration 0005_bookings_no_overlap; Drizzle cannot model it.
export const bookings = pgTable(
  "bookings",
  {
    id: id(),
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id),
    startsAt: timestamp("starts_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    endsAt: timestamp("ends_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    // Nullable, because a hold has no customer yet: the slot form carries a service, a start and an
    // idempotency token and nothing else. Feature 8 collects these at payment, where the provider's
    // checkout asks for them anyway. A placeholder would be worse than NULL — a row reading
    // customer@example.com is a lie in production data, Feature 9 would email it, and it would
    // collect in the customer history index below.
    customerName: text("customer_name"),
    customerEmail: text("customer_email"),
    customerPhone: text("customer_phone"),
    status: bookingStatus("status").notNull().default("pending"),
    holdExpiresAt: timestamp("hold_expires_at", {
      withTimezone: true,
      mode: "date",
    }),
    // The idempotency token the slot form carries, so one submit makes one hold and a second submit
    // of the same form answers with the hold the first one made. Nullable because a row written by
    // any other path — the harness, a payment flow, an owner-created booking — has no client token
    // and must not be forced to invent one.
    holdToken: text("hold_token"),
    // Owner-only operational notes for an appointment. Never surfaced on public customer pages or list exports.
    internalNotes: text("internal_notes"),
    ...timestamps(),
  },
  (table) => [
    check(
      "bookings_ends_after_starts",
      sql`${table.endsAt} > ${table.startsAt}`,
    ),
    // Pending always carries a hold expiry; every other status must clear it.
    check(
      "bookings_hold_invariant",
      sql`(${table.status} = 'pending') = (${table.holdExpiresAt} IS NOT NULL)`,
    ),
    // The guarantee the three columns used to carry as NOT NULL, moved to the moment it can actually
    // be met: a confirmed booking has a customer, and the database refuses one that does not.
    check(
      "bookings_confirmed_has_customer",
      sql`(${table.status} <> 'confirmed') OR (
        ${table.customerName} IS NOT NULL AND
        ${table.customerEmail} IS NOT NULL AND
        ${table.customerPhone} IS NOT NULL
      )`,
    ),
    index("bookings_service_starts_idx").on(table.serviceId, table.startsAt),
    index("bookings_hold_sweep_idx")
      .on(table.holdExpiresAt)
      .where(sql`${table.status} = 'pending'`),
    index("bookings_customer_email_idx").on(table.customerEmail),
    // One live hold per token. The predicate is what makes it a claim on a *live* hold rather than a
    // permanent one: once the row is expired, cancelled or confirmed the token is free again, so a
    // customer whose hold lapsed can hold the same slot again with the same form. Nulls never
    // conflict in a unique index, and excluding them here keeps the index to the rows it governs.
    uniqueIndex("bookings_hold_token_live_unique")
      .on(table.holdToken)
      .where(
        sql`${table.status} = 'pending' AND ${table.holdToken} IS NOT NULL`,
      ),
  ],
);
