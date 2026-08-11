import { relations } from "drizzle-orm";

import { bookings } from "./bookings";
import { payments } from "./payments";
import { reminders } from "./reminders";
import { services } from "./services";
import { webhookEvents } from "./webhooks";

// One central graph: domain files never import each other for relations, so no cycles.
export const servicesRelations = relations(services, ({ many }) => ({
  bookings: many(bookings),
}));

export const bookingsRelations = relations(bookings, ({ many, one }) => ({
  service: one(services, {
    fields: [bookings.serviceId],
    references: [services.id],
  }),
  payments: many(payments),
  reminders: many(reminders),
  webhookEvents: many(webhookEvents),
}));

export const paymentsRelations = relations(payments, ({ one }) => ({
  booking: one(bookings, {
    fields: [payments.bookingId],
    references: [bookings.id],
  }),
}));

export const remindersRelations = relations(reminders, ({ one }) => ({
  booking: one(bookings, {
    fields: [reminders.bookingId],
    references: [bookings.id],
  }),
}));

// Nullable on the webhook side, because a verified delivery can arrive for an order this application
// never made and there is then no booking to point at. The graph stays complete either way: the
// foreign key exists, so the relation does too.
export const webhookEventsRelations = relations(webhookEvents, ({ one }) => ({
  booking: one(bookings, {
    fields: [webhookEvents.bookingId],
    references: [bookings.id],
  }),
}));
