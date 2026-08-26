import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";

import {
  REMINDER_LEAD_MINUTES,
  REMINDER_MIN_LEAD_MINUTES,
} from "@/config/reminders";
import { getDb, type DbExecutor } from "@/db";
import { bookings, businessSettings, reminders, services } from "@/db/schema";

export type ReminderRow = typeof reminders.$inferSelect;
export type ReminderType = ReminderRow["type"];

export const ACTIVE_REMINDER_CHANNELS: readonly ReminderType[] = [
  "email",
  "whatsapp",
];

export function computeReminderScheduledAt(
  startsAt: Date,
  confirmedAt: Date,
): Date | null {
  const leadMs = startsAt.getTime() - confirmedAt.getTime();
  const minLeadMs = REMINDER_MIN_LEAD_MINUTES * 60_000;
  const defaultLeadMs = REMINDER_LEAD_MINUTES * 60_000;

  if (leadMs < minLeadMs) {
    return null;
  }

  if (leadMs >= defaultLeadMs) {
    return new Date(startsAt.getTime() - defaultLeadMs);
  }

  return new Date(startsAt.getTime() - minLeadMs);
}

export async function scheduleBookingReminders(
  options: {
    bookingId: string;
    startsAt: Date;
    confirmedAt: Date;
    channels?: readonly ReminderType[];
  },
  executor: DbExecutor = getDb(),
): Promise<number> {
  const scheduledAt = computeReminderScheduledAt(
    options.startsAt,
    options.confirmedAt,
  );
  if (scheduledAt === null) {
    return 0;
  }

  const channels = options.channels ?? ACTIVE_REMINDER_CHANNELS;
  if (channels.length === 0) {
    return 0;
  }

  const inserted = await executor
    .insert(reminders)
    .values(
      channels.map((type) => ({
        bookingId: options.bookingId,
        type,
        scheduledAt,
      })),
    )
    .onConflictDoNothing({
      target: [reminders.bookingId, reminders.type],
    })
    .returning({ id: reminders.id });

  return inserted.length;
}

export async function deleteUnsentRemindersForBooking(
  bookingId: string,
  executor: DbExecutor = getDb(),
): Promise<number> {
  const deleted = await executor
    .delete(reminders)
    .where(and(eq(reminders.bookingId, bookingId), isNull(reminders.sentAt)))
    .returning({ id: reminders.id });

  return deleted.length;
}

export async function findReminderById(
  reminderId: string,
  executor: DbExecutor = getDb(),
): Promise<ReminderRow | undefined> {
  const [row] = await executor
    .select()
    .from(reminders)
    .where(eq(reminders.id, reminderId));

  return row;
}

export async function listRemindersForBooking(
  bookingId: string,
  executor: DbExecutor = getDb(),
): Promise<ReminderRow[]> {
  return executor
    .select()
    .from(reminders)
    .where(eq(reminders.bookingId, bookingId))
    .orderBy(asc(reminders.type), asc(reminders.scheduledAt));
}

export async function resetFailedReminderForRetry(
  reminderId: string,
  bookingId: string,
  now: Date,
  executor: DbExecutor = getDb(),
): Promise<ReminderRow | undefined> {
  const [row] = await executor
    .update(reminders)
    .set({
      failedAt: null,
      failureCode: null,
      claimedAt: null,
      attempts: 0,
      scheduledAt: sql`LEAST(${reminders.scheduledAt}, ${now})`,
      updatedAt: now,
    })
    .where(
      and(
        eq(reminders.id, reminderId),
        eq(reminders.bookingId, bookingId),
        isNull(reminders.sentAt),
        isNotNull(reminders.failedAt),
      ),
    )
    .returning();

  return row;
}
