import { and, eq, sql } from "drizzle-orm";

import { getDb, type DbExecutor } from "@/db";
import { bookings, payments } from "@/db/schema";

export type PaymentReturnRow = {
  bookingStatus: (typeof bookings.$inferSelect)["status"];
  paymentStatus: (typeof payments.$inferSelect)["status"] | null;
  refundRequired: boolean | null;
};

// One statement reads the booking and its one live payment row. Failed attempts are not live by the
// same predicate as payments_booking_live_unique, so a failed attempt is the same honest "no payment"
// answer as a booking that never reached checkout.
export async function getPaymentReturnRow(
  bookingId: string,
  executor: DbExecutor = getDb(),
): Promise<PaymentReturnRow | undefined> {
  const [row] = await executor
    .select({
      bookingStatus: bookings.status,
      paymentStatus: payments.status,
      refundRequired: payments.refundRequired,
    })
    .from(bookings)
    .leftJoin(
      payments,
      and(
        eq(payments.bookingId, bookings.id),
        sql`${payments.status} <> 'failed'`,
      ),
    )
    .where(eq(bookings.id, bookingId));

  return row;
}
