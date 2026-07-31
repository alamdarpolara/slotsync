import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  lt,
  lte,
  sql,
} from "drizzle-orm";

import { getDb, type DbExecutor } from "@/db";
import { classifyWriteError, insertedRow } from "@/db/errors";
import { bookings, payments, services } from "@/db/schema";

// Read from drizzle/0005_bookings_no_overlap.sql, which is where bookings_no_overlap is written:
// WHERE (status IN ('pending', 'confirmed')). A hold that has lapsed but not been swept still
// blocks, because the constraint looks at the status column and nothing else.
export const BLOCKING_BOOKING_STATUSES = ["pending", "confirmed"] as const;

export type BlockingBooking = {
  id: string;
  serviceId: string;
  startsAt: Date;
  endsAt: Date;
  // The booked service's own cleanup gap, which is what widens the interval it occupies.
  bufferMinutes: number;
};

export type CalendarWindowBooking = {
  id: string;
  serviceId: string;
  status: BookingStatus;
  startsAt: Date;
  endsAt: Date;
  holdExpiresAt: Date | null;
  bufferMinutes: number;
};

// Every hold whose time has passed, in one statement: the partial index on hold_expires_at answers
// the WHERE, nothing is read first, and the cost does not grow with the rows it expires — which is
// what makes it cheap enough to run at the top of a read. bookings_hold_invariant ties the status to
// the expiry, so the same statement that changes one clears the other, and updated_at moves because
// the schema's $onUpdate fires on a Drizzle write.
export async function expireStaleHolds(
  now: Date,
  executor: DbExecutor = getDb(),
): Promise<number> {
  const expired = await executor
    .update(bookings)
    .set({ status: "expired", holdExpiresAt: null })
    .where(
      and(eq(bookings.status, "pending"), lte(bookings.holdExpiresAt, now)),
    )
    .returning({ id: bookings.id });

  return expired.length;
}

// The widest gap in the catalogue, so the window is fetched wide enough for a booking that ends
// before it to still reach inside. Zero when the catalogue is empty.
const widestBufferMinutes = sql`(
  select coalesce(max(${services.bufferMinutes}), 0) from ${services}
)`;

// One range scan for the whole day rather than a query per slot, using the same half-open range and
// the same && operator as the exclusion constraint so the gist index answers it.
export async function listBlockingBookings(
  from: Date,
  to: Date,
  executor: DbExecutor = getDb(),
): Promise<BlockingBooking[]> {
  // Cast, or PostgreSQL infers the bound instant from the interval and resolves the wrong operator.
  const window = sql`tstzrange(
    ${from}::timestamptz - make_interval(mins => ${widestBufferMinutes}),
    ${to}::timestamptz + make_interval(mins => ${widestBufferMinutes}),
    '[)'
  )`;

  return (
    executor
      .select({
        id: bookings.id,
        serviceId: bookings.serviceId,
        startsAt: bookings.startsAt,
        endsAt: bookings.endsAt,
        bufferMinutes: services.bufferMinutes,
      })
      .from(bookings)
      // service_id is NOT NULL with a foreign key, so an inner join cannot drop a booking.
      .innerJoin(services, eq(bookings.serviceId, services.id))
      .where(
        and(
          inArray(bookings.status, [...BLOCKING_BOOKING_STATUSES]),
          sql`tstzrange(${bookings.startsAt}, ${bookings.endsAt}, '[)') && ${window}`,
        ),
      )
      .orderBy(asc(bookings.startsAt))
  );
}

export async function listCalendarWindowBookings(
  from: Date,
  to: Date,
  executor: DbExecutor = getDb(),
): Promise<CalendarWindowBooking[]> {
  const window = sql`tstzrange(
    ${from}::timestamptz - make_interval(mins => ${widestBufferMinutes}),
    ${to}::timestamptz + make_interval(mins => ${widestBufferMinutes}),
    '[)'
  )`;

  return executor
    .select({
      id: bookings.id,
      serviceId: bookings.serviceId,
      status: bookings.status,
      startsAt: bookings.startsAt,
      endsAt: bookings.endsAt,
      holdExpiresAt: bookings.holdExpiresAt,
      bufferMinutes: services.bufferMinutes,
    })
    .from(bookings)
    .innerJoin(services, eq(bookings.serviceId, services.id))
    .where(
      sql`tstzrange(${bookings.startsAt}, ${bookings.endsAt}, '[)') && ${window}`,
    )
    .orderBy(asc(bookings.startsAt));
}

export type BookingRow = typeof bookings.$inferSelect;

export type BookingStatus = BookingRow["status"];

export type NewHold = {
  serviceId: string;
  startsAt: Date;
  endsAt: Date;
  holdExpiresAt: Date;
  holdToken: string;
};

// The widest buffer in the catalogue as a number, for the caller that has to derive lock keys from it
// rather than widen a range with it. Cast to int because max() over an integer column comes back as a
// bigint, which the driver would hand over as a string.
export async function readWidestBufferMinutes(
  executor: DbExecutor = getDb(),
): Promise<number> {
  const [row] = await executor
    .select({
      minutes: sql<number>`coalesce(max(${services.bufferMinutes}), 0)::int`,
    })
    .from(services);

  return row?.minutes ?? 0;
}
