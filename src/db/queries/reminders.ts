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

function mapClaimedRow(raw: Record<string, unknown>): ReminderRow {
  return {
    id: String(raw.id),
    bookingId: String(raw.booking_id),
    type: raw.type as ReminderType,
    scheduledAt: new Date(raw.scheduled_at as string | Date),
    sentAt: raw.sent_at ? new Date(raw.sent_at as string | Date) : null,
    claimedAt: raw.claimed_at
      ? new Date(raw.claimed_at as string | Date)
      : null,
    attempts: Number(raw.attempts),
    providerMessageId:
      typeof raw.provider_message_id === "string"
        ? raw.provider_message_id
        : null,
    failedAt: raw.failed_at ? new Date(raw.failed_at as string | Date) : null,
    failureCode: typeof raw.failure_code === "string" ? raw.failure_code : null,
    createdAt: new Date(raw.created_at as string | Date),
    updatedAt: new Date(raw.updated_at as string | Date),
  };
}

// Atomically lock and lease one due reminder row by id using FOR UPDATE SKIP LOCKED.
export async function claimReminderById(
  reminderId: string,
  now: Date,
  staleBefore: Date,
  executor: DbExecutor = getDb(),
): Promise<ReminderRow | undefined> {
  const result = await executor.execute(sql`
    WITH candidate AS (
      SELECT ${reminders.id}
      FROM ${reminders}
      WHERE ${reminders.id} = ${reminderId}
        AND ${reminders.scheduledAt} <= ${now}
        AND ${reminders.sentAt} IS NULL
        AND ${reminders.failedAt} IS NULL
        AND (${reminders.claimedAt} IS NULL OR ${reminders.claimedAt} <= ${staleBefore})
      FOR UPDATE SKIP LOCKED
    )
    UPDATE ${reminders} AS r
    SET claimed_at = ${now},
        attempts = r.attempts + 1,
        updated_at = ${now}
    FROM candidate
    WHERE r.id = candidate.id
    RETURNING r.*
  `);

  const raw = result.rows[0] as Record<string, unknown> | undefined;
  return raw ? mapClaimedRow(raw) : undefined;
}

// Atomically lock and lease the next due reminder row across configured channels using FOR UPDATE SKIP LOCKED.
export async function claimNextDueReminder(
  options: {
    now: Date;
    staleBefore: Date;
    channels: readonly ReminderType[];
    excludeIds: readonly string[];
  },
  executor: DbExecutor = getDb(),
): Promise<ReminderRow | undefined> {
  const { now, staleBefore, channels, excludeIds } = options;
  if (channels.length === 0) {
    return undefined;
  }

  const channelPredicate = inArray(reminders.type, [...channels]);
  const excludePredicate =
    excludeIds.length > 0
      ? sql`AND ${reminders.id} NOT IN (${sql.join(
          excludeIds.map((id) => sql`${id}`),
          sql`, `,
        )})`
      : sql``;

  const result = await executor.execute(sql`
    WITH candidate AS (
      SELECT ${reminders.id}
      FROM ${reminders}
      WHERE ${reminders.scheduledAt} <= ${now}
        AND ${reminders.sentAt} IS NULL
        AND ${reminders.failedAt} IS NULL
        AND (${reminders.claimedAt} IS NULL OR ${reminders.claimedAt} <= ${staleBefore})
        AND ${channelPredicate}
        ${excludePredicate}
      ORDER BY ${reminders.scheduledAt} ASC, ${reminders.id} ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    UPDATE ${reminders} AS r
    SET claimed_at = ${now},
        attempts = r.attempts + 1,
        updated_at = ${now}
    FROM candidate
    WHERE r.id = candidate.id
    RETURNING r.*
  `);

  const raw = result.rows[0] as Record<string, unknown> | undefined;
  return raw ? mapClaimedRow(raw) : undefined;
}

export type ReminderDispatchBookingContext = {
  bookingId: string;
  bookingStatus: (typeof bookings.$inferSelect)["status"];
  startsAt: Date;
  endsAt: Date;
  customerName: string | null;
  customerEmail: string | null;
  customerPhone: string | null;
  serviceName: string;
  businessName: string | null;
  businessTimezone: string | null;
  emailRemindersEnabled: boolean;
  whatsappRemindersEnabled: boolean;
};

export async function readReminderDispatchContext(
  bookingId: string,
  executor: DbExecutor = getDb(),
): Promise<ReminderDispatchBookingContext | undefined> {
  const [bookingRow] = await executor
    .select({
      bookingId: bookings.id,
      bookingStatus: bookings.status,
      startsAt: bookings.startsAt,
      endsAt: bookings.endsAt,
      customerName: bookings.customerName,
      customerEmail: bookings.customerEmail,
      customerPhone: bookings.customerPhone,
      serviceName: services.name,
    })
    .from(bookings)
    .innerJoin(services, eq(bookings.serviceId, services.id))
    .where(eq(bookings.id, bookingId));

  if (!bookingRow) {
    return undefined;
  }

  const [settingsRow] = await executor
    .select({
      businessName: businessSettings.businessName,
      businessTimezone: businessSettings.timezone,
      emailRemindersEnabled: businessSettings.emailRemindersEnabled,
      whatsappRemindersEnabled: businessSettings.whatsappRemindersEnabled,
    })
    .from(businessSettings)
    .limit(1);

  return {
    ...bookingRow,
    businessName: settingsRow?.businessName ?? null,
    businessTimezone: settingsRow?.businessTimezone ?? null,
    emailRemindersEnabled: settingsRow?.emailRemindersEnabled ?? true,
    whatsappRemindersEnabled: settingsRow?.whatsappRemindersEnabled ?? true,
  };
}

export async function markReminderSent(
  reminderId: string,
  providerMessageId: string,
  now: Date,
  executor: DbExecutor = getDb(),
): Promise<ReminderRow | undefined> {
  const [row] = await executor
    .update(reminders)
    .set({
      sentAt: now,
      providerMessageId,
      claimedAt: null,
      failedAt: null,
      failureCode: null,
      updatedAt: now,
    })
    .where(and(eq(reminders.id, reminderId), isNull(reminders.sentAt)))
    .returning();

  return row;
}

export async function markReminderPermanentlyFailed(
  reminderId: string,
  failureCode: string,
  now: Date,
  executor: DbExecutor = getDb(),
): Promise<ReminderRow | undefined> {
  const [row] = await executor
    .update(reminders)
    .set({
      failedAt: now,
      failureCode,
      claimedAt: null,
      updatedAt: now,
    })
    .where(and(eq(reminders.id, reminderId), isNull(reminders.sentAt)))
    .returning();

  return row;
}

export async function releaseReminderClaim(
  reminderId: string,
  options: { revertAttempt?: boolean; now: Date },
  executor: DbExecutor = getDb(),
): Promise<ReminderRow | undefined> {
  const [row] = await executor
    .update(reminders)
    .set({
      claimedAt: null,
      ...(options.revertAttempt
        ? { attempts: sql`GREATEST(${reminders.attempts} - 1, 0)` }
        : {}),
      updatedAt: options.now,
    })
    .where(
      and(
        eq(reminders.id, reminderId),
        isNull(reminders.sentAt),
        isNull(reminders.failedAt),
      ),
    )
    .returning();

  return row;
}
