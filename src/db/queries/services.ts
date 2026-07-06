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
