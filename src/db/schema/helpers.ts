import { timestamp, uuid } from "drizzle-orm/pg-core";

// Fresh builder per call: a column builder carries its config, so instances must not be shared.
export function id() {
  return uuid("id").defaultRandom().primaryKey();
}

// $onUpdate fires on Drizzle writes; raw SQL must maintain updated_at itself.
export function timestamps() {
  return {
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  };
}
