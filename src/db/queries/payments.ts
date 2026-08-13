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

// What a booking looks like at the moment somebody asks to pay for it: the booking's own state, and the
// three facts about the service that decide the charge.
//
// One join rather than two queries, because the amount and the currency have to be read from the same
// instant as the status that makes them chargeable — and because they come from the **service** row and
// not from the caller. A caller that passes an amount is ignored, and the only way to make that true
// rather than intended is to never ask the caller for one.
export type PayableBooking = {
  bookingId: string;
  status: (typeof bookings.$inferSelect)["status"];
  holdExpiresAt: Date | null;
  serviceId: string;
  serviceName: string;
  // Integer minor units, exactly as the catalogue stores them.
  servicePrice: number;
  // char(3), so a shorter code arrives padded; the router folds it and the ledger keeps it as stored.
  serviceCurrency: string;
  customerName: string | null;
  customerEmail: string | null;
  customerPhone: string | null;
};

export async function getPayableBooking(
  bookingId: string,
  executor: DbExecutor = getDb(),
): Promise<PayableBooking | undefined> {
  const [row] = await executor
    .select({
      bookingId: bookings.id,
      status: bookings.status,
      holdExpiresAt: bookings.holdExpiresAt,
      serviceId: bookings.serviceId,
      serviceName: services.name,
      servicePrice: services.price,
      serviceCurrency: services.currency,
      customerName: bookings.customerName,
      customerEmail: bookings.customerEmail,
      customerPhone: bookings.customerPhone,
    })
    .from(bookings)
    .innerJoin(services, eq(bookings.serviceId, services.id))
    .where(eq(bookings.id, bookingId));

  return row;
}

// The three details the pay step collected, written to the row that already holds the hold.
//
// Written before the order exists and not after, so that a provider failure leaves them stored: the
// customer who retries is not asked for their name a second time, and a retry is one click down the
// same path rather than a form to fill in again. `bookings_confirmed_has_customer` is satisfied by the
// same three columns, which is the guarantee confirmation needs and cannot fake.
export async function storeCustomerDetails(
  bookingId: string,
  details: {
    customerName: string;
    customerEmail: string;
    customerPhone: string;
  },
  executor: DbExecutor = getDb(),
): Promise<void> {
  await executor
    .update(bookings)
    .set({
      customerName: details.customerName,
      customerEmail: details.customerEmail,
      customerPhone: details.customerPhone,
    })
    .where(eq(bookings.id, bookingId));
}
