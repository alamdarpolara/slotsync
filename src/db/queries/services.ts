import { asc, eq, inArray, sql } from "drizzle-orm";

import { getDb, type DbExecutor } from "@/db";
import { classifyWriteError, insertedRow } from "@/db/errors";
import { bookings, payments, services } from "@/db/schema";

export type ServiceRow = typeof services.$inferSelect;
export type NewService = {
  name: string;
  description?: string;
  durationMinutes: number;
  bufferMinutes: number;
  price: number;
  currency: string;
  active: boolean;
};
export type ServicePatch = Partial<NewService>;

export async function createService(input: NewService): Promise<ServiceRow> {
  const rows = await getDb().insert(services).values(input).returning();

  return insertedRow(rows, "service insert");
}

// Undefined when no row carries the identifier, which the caller reports as a missing service.
export async function updateService(
  id: string,
  patch: ServicePatch,
): Promise<ServiceRow | undefined> {
  const [row] = await getDb()
    .update(services)
    .set(patch)
    .where(eq(services.id, id))
    .returning();

  return row;
}

export async function setServiceActive(
  id: string,
  active: boolean,
): Promise<ServiceRow | undefined> {
  const [row] = await getDb()
    .update(services)
    .set({ active })
    .where(eq(services.id, id))
    .returning();

  return row;
}

export async function listServices(filter: {
  activeOnly: boolean;
}): Promise<ServiceRow[]> {
  return getDb()
    .select()
    .from(services)
    .where(filter.activeOnly ? eq(services.active, true) : undefined)
    .orderBy(asc(services.name));
}

export async function getService(
  id: string,
  executor: DbExecutor = getDb(),
): Promise<ServiceRow | undefined> {
  const [row] = await executor
    .select()
    .from(services)
    .where(eq(services.id, id));

  return row;
}

export async function countBookingsByServiceIds(
  serviceIds: readonly string[],
  executor: DbExecutor = getDb(),
): Promise<Map<string, number>> {
  if (serviceIds.length === 0) {
    return new Map();
  }

  const rows = await executor
    .select({
      serviceId: bookings.serviceId,
      total: sql<number>`count(*)::int`,
    })
    .from(bookings)
    .where(inArray(bookings.serviceId, [...serviceIds]))
    .groupBy(bookings.serviceId);

  const counts = new Map<string, number>();
  for (const row of rows) {
    counts.set(row.serviceId, row.total);
  }
  return counts;
}

export async function countBookingsForService(
  serviceId: string,
  executor: DbExecutor = getDb(),
): Promise<number> {
  const [row] = await executor
    .select({ total: sql<number>`count(*)::int` })
    .from(bookings)
    .where(eq(bookings.serviceId, serviceId));

  return row?.total ?? 0;
}

export type ServiceLedgerActivityRow = {
  id: string;
  name: string;
  currency: string;
  hasBookingsOrPayments: boolean;
};

export async function listServicesWithLedgerActivity(
  executor: DbExecutor = getDb(),
): Promise<ServiceLedgerActivityRow[]> {
  const serviceRows = await executor
    .select({
      id: services.id,
      name: services.name,
      currency: services.currency,
    })
    .from(services)
    .orderBy(asc(services.name));

  if (serviceRows.length === 0) {
    return [];
  }

  const serviceIds = serviceRows.map((row) => row.id);
  const [bookingRows, paymentRows] = await Promise.all([
    executor
      .selectDistinct({ serviceId: bookings.serviceId })
      .from(bookings)
      .where(inArray(bookings.serviceId, serviceIds)),
    executor
      .selectDistinct({ serviceId: bookings.serviceId })
      .from(payments)
      .innerJoin(bookings, eq(payments.bookingId, bookings.id))
      .where(inArray(bookings.serviceId, serviceIds)),
  ]);

  const activeLedgerServiceIds = new Set<string>([
    ...bookingRows.map((row) => row.serviceId),
    ...paymentRows.map((row) => row.serviceId),
  ]);

  return serviceRows.map((row) => ({
    ...row,
    hasBookingsOrPayments: activeLedgerServiceIds.has(row.id),
  }));
}

export async function updateServiceCurrency(
  id: string,
  currency: string,
  executor: DbExecutor = getDb(),
): Promise<void> {
  await executor.update(services).set({ currency }).where(eq(services.id, id));
}

export async function deleteServiceById(
  id: string,
  executor: DbExecutor = getDb(),
): Promise<boolean> {
  try {
    const removed = await executor
      .delete(services)
      .where(eq(services.id, id))
      .returning({ id: services.id });

    return removed.length > 0;
  } catch (error) {
    throw classifyWriteError(error);
  }
}
