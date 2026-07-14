import { and, asc, eq, gte, isNotNull, lte } from "drizzle-orm";

import { getDb, type DbExecutor } from "@/db";
import { classifyWriteError, insertedRow } from "@/db/errors";
import { dateExceptions, weeklyHours } from "@/db/schema";

// PostgreSQL reports a time column with seconds, so a stored 09:00 reads back as 09:00:00.
export type WeeklyHoursRow = typeof weeklyHours.$inferSelect;
export type WeeklyHoursDay = {
  weekday: number;
  opens: string;
  closes: string;
};

export type DateExceptionRow = typeof dateExceptions.$inferSelect;
export type ExceptionBlockInput = {
  date: string;
  startsAt: Date | null;
  endsAt: Date | null;
};
