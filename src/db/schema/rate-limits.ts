import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

// Shared PostgreSQL rate-limit counters across instances and restarts, keyed by "<address|shared>:<class>".
export const rateLimitBuckets = pgTable(
  "rate_limit_buckets",
  {
    key: text("key").primaryKey(),
    windowStartedAt: timestamp("window_started_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    count: integer("count").notNull(),
  },
  (t) => [
    index("rate_limit_buckets_window_started_idx").on(t.windowStartedAt),
    check("rate_limit_buckets_count_positive", sql`${t.count} >= 1`),
  ],
);
