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

// Both time columns are NOT NULL, so a weekday missing from the list is closed and stores no row.
export async function replaceWeeklyHours(
  days: WeeklyHoursDay[],
): Promise<void> {
  const db = getDb();

  await db.transaction(async (tx) => {
    await tx.delete(weeklyHours);

    if (days.length > 0) {
      await tx.insert(weeklyHours).values(days);
    }
  });
}

export async function listWeeklyHours(
  executor: DbExecutor = getDb(),
): Promise<WeeklyHoursRow[]> {
  return executor.select().from(weeklyHours).orderBy(asc(weeklyHours.weekday));
}

export async function insertExceptionBlock(
  block: ExceptionBlockInput,
): Promise<DateExceptionRow> {
  try {
    const rows = await getDb().insert(dateExceptions).values(block).returning();

    return insertedRow(rows, "exception block insert");
  } catch (error) {
    throw classifyWriteError(error);
  }
}

export async function getExceptionBlockById(
  id: string,
  executor: DbExecutor = getDb(),
): Promise<DateExceptionRow | undefined> {
  const [row] = await executor
    .select()
    .from(dateExceptions)
    .where(eq(dateExceptions.id, id));

  return row;
}

export async function updateExceptionBlockById(
  id: string,
  block: ExceptionBlockInput,
  executor: DbExecutor = getDb(),
): Promise<DateExceptionRow | undefined> {
  try {
    const [row] = await executor
      .update(dateExceptions)
      .set({
        date: block.date,
        startsAt: block.startsAt,
        endsAt: block.endsAt,
      })
      .where(eq(dateExceptions.id, id))
      .returning();

    return row;
  } catch (error) {
    throw classifyWriteError(error);
  }
}

// False when no row carried the identifier, so a stale screen reports a missing block.
export async function deleteExceptionBlock(id: string): Promise<boolean> {
  const removed = await getDb()
    .delete(dateExceptions)
    .where(eq(dateExceptions.id, id))
    .returning({ id: dateExceptions.id });

  return removed.length > 0;
}

export async function listExceptionBlocksOn(
  date: string,
  executor: DbExecutor = getDb(),
): Promise<DateExceptionRow[]> {
  return executor
    .select()
    .from(dateExceptions)
    .where(eq(dateExceptions.date, date))
    .orderBy(asc(dateExceptions.startsAt));
}

export async function listExceptionBlocksBetween(
  fromDate: string,
  toDate: string,
): Promise<DateExceptionRow[]> {
  return getDb()
    .select()
    .from(dateExceptions)
    .where(
      and(gte(dateExceptions.date, fromDate), lte(dateExceptions.date, toDate)),
    )
    .orderBy(asc(dateExceptions.date), asc(dateExceptions.startsAt));
}

export async function listExceptionBlocksFrom(
  fromDate: string,
  limit = 200,
): Promise<DateExceptionRow[]> {
  return getDb()
    .select()
    .from(dateExceptions)
    .where(gte(dateExceptions.date, fromDate))
    .orderBy(
      asc(dateExceptions.date),
      asc(dateExceptions.startsAt),
      asc(dateExceptions.id),
    )
    .limit(limit);
}

export async function listTimedExceptionBlocks(
  executor: DbExecutor = getDb(),
): Promise<DateExceptionRow[]> {
  return executor
    .select()
    .from(dateExceptions)
    .where(
      and(isNotNull(dateExceptions.startsAt), isNotNull(dateExceptions.endsAt)),
    )
    .orderBy(asc(dateExceptions.date), asc(dateExceptions.startsAt));
}

export async function replaceTimedExceptionBlocks(
  rows: DateExceptionRow[],
  executor: DbExecutor = getDb(),
): Promise<void> {
  await executor
    .delete(dateExceptions)
    .where(
      and(isNotNull(dateExceptions.startsAt), isNotNull(dateExceptions.endsAt)),
    );

  if (rows.length > 0) {
    try {
      await executor.insert(dateExceptions).values(rows);
    } catch (error) {
      throw classifyWriteError(error);
    }
  }
}
