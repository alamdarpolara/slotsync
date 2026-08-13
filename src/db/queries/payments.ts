import { and, eq, isNull, sql } from "drizzle-orm";

import { getDb, type DbExecutor } from "@/db";
import { classifyWriteError, insertedRow } from "@/db/errors";
import { bookings, payments, services } from "@/db/schema";

// The reads and writes the order path needs, each one statement.
//
// Kept beside the other query modules rather than inside the service for the reason the layering rule
// gives: nothing under `src/services/` imports `drizzle-orm` or writes raw SQL, and a service that did
// would be the second place a table's shape is known. Every function here takes an executor so the
// service can run them all inside one transaction, and defaults to the pool so a read on its own is
// still possible.

export type PaymentRow = typeof payments.$inferSelect;

