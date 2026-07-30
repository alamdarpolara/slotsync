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
