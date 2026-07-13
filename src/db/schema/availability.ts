import { sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  pgTable,
  smallint,
  time,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import { id, timestamps } from "./helpers";

// 0 = Sunday, matching JavaScript getDay() and PostgreSQL EXTRACT(DOW).
export const weeklyHours = pgTable(
  "weekly_hours",
  {
    id: id(),
    weekday: smallint("weekday").notNull(),
    // Wall-clock local time; conversion to UTC belongs to slot calculation (see findings).
    opens: time("opens").notNull(),
    closes: time("closes").notNull(),
    ...timestamps(),
  },
  (table) => [
    check(
      "weekly_hours_weekday_range",
      sql`${table.weekday} >= 0 AND ${table.weekday} <= 6`,
    ),
    check(
      "weekly_hours_opens_before_closes",
      sql`${table.opens} < ${table.closes}`,
    ),
    index("weekly_hours_weekday_idx").on(table.weekday),
  ],
);

// An exception replaces the weekly hours for its date; a null pair means the date is closed.
// A date may hold several blocks, so a morning and an afternoon can be set separately.
export const dateExceptions = pgTable(
  "date_exceptions",
  {
    id: id(),
    // Local business date; the service layer keeps it in step with the instants below.
    date: date("date").notNull(),
    // UTC instants, converted from the owner's wall-clock times where the timezone is known.
    startsAt: timestamp("starts_at", { withTimezone: true, mode: "date" }),
    endsAt: timestamp("ends_at", { withTimezone: true, mode: "date" }),
    ...timestamps(),
  },
  (table) => [
    check(
      "date_exceptions_both_or_neither",
      sql`(${table.startsAt} IS NULL) = (${table.endsAt} IS NULL)`,
    ),
    check(
      "date_exceptions_ends_after_starts",
      sql`${table.startsAt} IS NULL OR ${table.endsAt} > ${table.startsAt}`,
    ),
    index("date_exceptions_date_idx").on(table.date),
    // A null range conflicts with nothing, so the exclusion below cannot stop a second closed row.
    uniqueIndex("date_exceptions_one_closed_per_date")
      .on(table.date)
      .where(sql`${table.startsAt} IS NULL AND ${table.endsAt} IS NULL`),
    // The no-overlap exclusion lives in migration 0009; Drizzle cannot model it.
  ],
);
