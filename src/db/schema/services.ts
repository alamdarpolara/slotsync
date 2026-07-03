import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  index,
  integer,
  pgTable,
  text,
} from "drizzle-orm/pg-core";

import { id, timestamps } from "./helpers";

export const services = pgTable(
  "services",
  {
    id: id(),
    name: text("name").notNull(),
    description: text("description"),
    durationMinutes: integer("duration_minutes").notNull(),
    // Cleanup gap kept free after a booking ends, before the next one may start.
    bufferMinutes: integer("buffer_minutes").notNull().default(0),
    // Smallest currency unit (paise, cents); never a float.
    price: integer("price").notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    active: boolean("active").notNull().default(true),
    ...timestamps(),
  },
  (table) => [
    check(
      "services_duration_minutes_positive",
      sql`${table.durationMinutes} > 0`,
    ),
    check(
      "services_buffer_minutes_non_negative",
      sql`${table.bufferMinutes} >= 0`,
    ),
    check("services_price_non_negative", sql`${table.price} >= 0`),
    // Public catalogue lists active services by name; inactive rows stay out of the index.
    index("services_active_idx")
      .on(table.name)
      .where(sql`${table.active}`),
  ],
);
