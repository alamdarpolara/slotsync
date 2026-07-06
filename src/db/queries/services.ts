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

