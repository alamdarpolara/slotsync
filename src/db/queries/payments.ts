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

export type NewPaymentClaim = {
  bookingId: string;
  // The column's own type rather than `ProviderName` from the provider interface: `src/db` sits below
  // `src/services` and may not import from it, and the enum in `src/db/schema/payments.ts` is the
  // authoritative spelling of the two names anyway. That the interface's union and this enum agree is
  // asserted by a case rather than left to two files happening to match.
  provider: PaymentRow["provider"];
  amount: number;
  currency: string;
};

// The claim: one `created` row, with no order reference in it yet.
//
// This is the row that makes "two clicks, two requests in flight, one order" a fact the database holds.
// It is committed *before* the provider is asked, so the second of two concurrent requests collides with
// `payments_booking_live_unique` and is answered with the winner's row instead of making a second order
// at a provider that would happily create one. `provider_order_id` is null because nothing exists to put
// in it — the provider has not been called yet, and a value it never issued would be a lie in a money
// table that a crash between the claim and the answer would leave there permanently.
export async function insertPaymentClaim(
  claim: NewPaymentClaim,
  executor: DbExecutor = getDb(),
): Promise<PaymentRow> {
  try {
    const rows = await executor
      .insert(payments)
      .values({
        bookingId: claim.bookingId,
        provider: claim.provider,
        providerOrderId: null,
        amount: claim.amount,
        currency: claim.currency,
        status: "created",
      })
      .returning();

    return insertedRow(rows, "payment claim insert");
  } catch (error) {
    throw classifyWriteError(error);
  }
}

// The live row a booking already has, which is what the loser of a race is answered with. At most one,
// because the partial unique index that just refused the insert is the same one this reads through.
export async function findLivePaymentByBooking(
  bookingId: string,
  executor: DbExecutor = getDb(),
): Promise<PaymentRow | undefined> {
  const [row] = await executor
    .select()
    .from(payments)
    .where(
      and(
        eq(payments.bookingId, bookingId),
        // The same predicate the index carries, spelled out rather than left to the reader to recall:
        // a `failed` attempt is a record and not a claim, so it does not block the retry that follows.
        sql`${payments.status} <> 'failed'`,
      ),
    );

  return row;
}

// A refused insert aborts the transaction that ran it, and the loser has to read the row that won after
// the one that lost — so the claim runs inside a savepoint, exactly as the hold insert does. Two
// functions rather than an interpolated name, because a savepoint name cannot be a bind parameter and
// nothing here should ever concatenate one.
export async function beginPaymentInsert(
  executor: DbExecutor = getDb(),
): Promise<void> {
  await executor.execute(sql`savepoint payment_claim`);
}

export async function undoPaymentInsert(
  executor: DbExecutor = getDb(),
): Promise<void> {
  await executor.execute(sql`rollback to savepoint payment_claim`);
}

// The claim, marked `failed`, because the provider would not make an order for it.
// This is what frees the retry. `payments_booking_live_unique` excludes `failed` rows by name,
// so a customer whose attempt never reached a payable order can try again on the same booking
// without anything having to delete a record of the first one — and the record is worth keeping,
// because an attempt that a provider refused is the thing an owner asks about later. The row
// keeps the amount and currency it was claimed with, so the attempt says what was asked for even
// though nothing was made. Guarded on the reference still being null: a row that has an order at
// the provider is not one this application may mark failed, because the money-side truth would
// then be contradicted by the ledger rather than recorded by it.
export async function failPaymentClaim(
  paymentId: string,
  executor: DbExecutor = getDb(),
): Promise<PaymentRow | undefined> {
  const [row] = await executor
    .update(payments)
    .set({
      status: "failed",
      attentionFlaggedAt: null,
      attentionReason: null,
    })
    .where(and(eq(payments.id, paymentId), isNull(payments.providerOrderId)))
    .returning();

  return row;
}

// The order reference, written back once the provider has answered, in the second short transaction.
//
// Guarded on the reference still being null so a late answer from a provider that was called twice
// cannot overwrite the one already recorded, and so the statement that writes it is also the statement
// that proves it was the first to.
export async function recordProviderOrder(
  paymentId: string,
  providerOrderId: string,
  executor: DbExecutor = getDb(),
): Promise<PaymentRow | undefined> {
  const [row] = await executor
    .update(payments)
    .set({ providerOrderId })
    .where(and(eq(payments.id, paymentId), isNull(payments.providerOrderId)))
    .returning();

  return row;
}
