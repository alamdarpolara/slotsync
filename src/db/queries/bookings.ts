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

// One hold, written by the only path that writes one. No contact details: a hold has no customer yet,
// which is what bookings_confirmed_has_customer allows and what Feature 8 fills at payment. A
// refusal by the exclusion constraint or by the token index is translated here and interpreted by the
// caller, so a raw driver error never reaches an action.
export async function insertHold(
  hold: NewHold,
  executor: DbExecutor = getDb(),
): Promise<BookingRow> {
  try {
    const rows = await executor
      .insert(bookings)
      .values({
        serviceId: hold.serviceId,
        startsAt: hold.startsAt,
        endsAt: hold.endsAt,
        status: "pending",
        holdExpiresAt: hold.holdExpiresAt,
        holdToken: hold.holdToken,
      })
      .returning();

    return insertedRow(rows, "hold insert");
  } catch (error) {
    throw classifyWriteError(error);
  }
}

// The live hold a token has already made, which is what lets a replayed submit answer with the hold it
// meant rather than with an error. The partial unique index answers it: one row at most.
export async function findPendingHoldByToken(
  token: string,
  executor: DbExecutor = getDb(),
): Promise<BookingRow | undefined> {
  const [row] = await executor
    .select()
    .from(bookings)
    .where(and(eq(bookings.holdToken, token), eq(bookings.status, "pending")));

  return row;
}

// The keys are derived in src/services/hold.ts and taken here, in the order given, one statement each.
// Sequential rather than Promise.all because ascending order is what stops two multi-date holds from
// deadlocking, and a parallel batch would hand that order to the pool. xact-scoped, so they are
// released by the commit or rollback of the transaction that took them and cannot outlive it.
export async function takeHoldLocks(
  keys: readonly string[],
  executor: DbExecutor = getDb(),
): Promise<void> {
  for (const key of keys) {
    await executor.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`,
    );
  }
}

// What the hold page reads: one row and the service it names, in one statement.
//
// The selection is the page's whole vocabulary and nothing else. The three contact columns are here
// because a hold can now have them: the pay step's action stores what its visitor typed at the moment
// it claims an order, and a step that asked for the same three again on the way back would be a form
// that had forgotten what it was told. They are that visitor's own values arriving at the address they
// were sent to — the same capability that already exposed the time — and they are read as stored
// rather than as parsed, so what the fields show is what the row holds.
//
// Still deliberately absent: the token, which is what makes a submit idempotent and is no use to a
// reader; and the service's buffer, which is the owner's cleanup rule and not something a customer's
// page has any reason to name. What is left is what a person who held this time already knows — the
// service, how long it runs, what it costs, when it was — plus what they themselves typed into it,
// plus the one payment row that a pay step on this page cannot do without.
//
// The settings row is not joined here, and that is a decision rather than an oversight: a missing
// settings row and an identifier that matches no row have to stay two different answers, because one
// is a page that says the business is not set up and the other is the route's not-found. A join would
// collapse them into one empty result, and a left join would leave the timezone validation in
// readBusinessContext to be written a second time here.
//
// The payment row *is* left-joined, and that costs the read nothing: it is one more join in the same
// statement rather than a second statement, which is what keeps this page at two statements however
// far a hold has got. At most one row can match, because `payments_booking_live_unique` — the partial
// unique index on `booking_id` that excludes `failed` — is the same guarantee the join's predicate
// spells out, so the join cannot multiply the hold. A hold that never reached the pay step joins to
// nothing and every payment column arrives null, which is how the page tells "no order yet" from
// "an order exists" without asking a second question.
// The provider column's own type, spelled the way `BookingStatus` is spelled from the booking row: the
// enum in `src/db/schema/payments.ts` is the authoritative list of the two names, so a third provider
// arrives there first and this alias follows it rather than being edited to match.
export type PaymentProvider = (typeof payments.$inferSelect)["provider"];
export type PaymentStatus = (typeof payments.$inferSelect)["status"];

export type HoldPageRow = {
  id: string;
  serviceId: string;
  status: BookingStatus;
  startsAt: Date;
  endsAt: Date;
  holdExpiresAt: Date | null;
  serviceName: string;
  durationMinutes: number;
  price: number;
  currency: string;
  // All three or none, because the one statement that writes them writes them together and
  // bookings_confirmed_has_customer refuses a confirmed row missing any of them. Typed as three
  // separate nulls rather than as one optional object so that the read cannot invent a shape the
  // columns do not have.
  customerName: string | null;
  customerEmail: string | null;
  customerPhone: string | null;
  // All six or none, for the same reason and from the same index: the live payment row this hold has,
  // which is the row the pay control opens a checkout from. `paymentOrderId` is nullable on its own
  // account — a claim commits before the provider is called, so a row can exist with no reference in it
  // yet, and a control with no order to open has nothing to open.
  paymentId: string | null;
  paymentProvider: PaymentProvider | null;
  paymentStatus: PaymentStatus | null;
  paymentOrderId: string | null;
  paymentAmount: number | null;
  paymentCurrency: string | null;
};

export async function getHoldPageRow(
  holdId: string,
  executor: DbExecutor = getDb(),
): Promise<HoldPageRow | undefined> {
  const [row] = await executor
    .select({
      id: bookings.id,
      serviceId: bookings.serviceId,
      status: bookings.status,
      startsAt: bookings.startsAt,
      endsAt: bookings.endsAt,
      holdExpiresAt: bookings.holdExpiresAt,
      serviceName: services.name,
      durationMinutes: services.durationMinutes,
      price: services.price,
      currency: services.currency,
      customerName: bookings.customerName,
      customerEmail: bookings.customerEmail,
      customerPhone: bookings.customerPhone,
      paymentId: payments.id,
      paymentProvider: payments.provider,
      paymentStatus: payments.status,
      paymentOrderId: payments.providerOrderId,
      paymentAmount: payments.amount,
      paymentCurrency: payments.currency,
    })
    .from(bookings)
    .innerJoin(services, eq(bookings.serviceId, services.id))
    // The live payment row, joined on the same predicate `payments_booking_live_unique` carries: one
    // booking, at most one row that is not `failed`. Left rather than inner because most holds have no
    // payment at all and the page has to render those too — and in the same statement, so a hold that
    // never paid costs what it cost before this join existed.
    .leftJoin(
      payments,
      and(
        eq(payments.bookingId, bookings.id),
        sql`${payments.status} <> 'failed'`,
      ),
    )
    .where(eq(bookings.id, holdId));

  return row;
}

// Letting a hold go, in one statement and with no lock: freeing a slot is not contending for one, so
// there is nothing to take an advisory lock for and no transaction to open.
//
// The WHERE is the whole decision, and `status = 'pending'` on its own would not be enough. A row whose
// ten minutes have gone by is still pending until something sweeps it, so cancelling on status alone
// would make the answer depend on whether a read of the day had happened to run first — the one thing
// the hold page went to some trouble not to do. The expiry is compared here as well, with the boundary
// decideHoldState uses: strictly ahead of `now`, so at the expiry itself the sweep wins and the release
// agrees with it.
//
// bookings_hold_invariant ties the status to the expiry, so the statement that changes one clears the
// other, and updated_at moves because the schema's $onUpdate fires on a Drizzle write. Returns how many
// rows it cancelled: one, or none because the hold had already ended or the identifier names no row.
export async function cancelLiveHold(
  holdId: string,
  now: Date,
  executor: DbExecutor = getDb(),
): Promise<number> {
  const cancelled = await executor
    .update(bookings)
    .set({ status: "cancelled", holdExpiresAt: null })
    .where(
      and(
        eq(bookings.id, holdId),
        eq(bookings.status, "pending"),
        gt(bookings.holdExpiresAt, now),
      ),
    )
    .returning({ id: bookings.id });

  return cancelled.length;
}

// One column, for the answer a release owes when it changed nothing: "that hold has ended" and "there
// is no such hold" are different sentences, and only the row can say which is true. Not getHoldPageRow,
// which joins the service to render a wall clock this path never shows.
export async function getBookingStatus(
  holdId: string,
  executor: DbExecutor = getDb(),
): Promise<BookingStatus | undefined> {
  const [row] = await executor
    .select({ status: bookings.status })
    .from(bookings)
    .where(eq(bookings.id, holdId));

  return row?.status;
}

// A refused insert aborts the transaction that ran it, and the token rule has to read the row that won
// after the one that lost — so the hold insert runs inside a savepoint. Two functions rather than an
// interpolated name, because a savepoint name cannot be a bind parameter and nothing here should ever
// concatenate one.
export async function beginHoldInsert(
  executor: DbExecutor = getDb(),
): Promise<void> {
  await executor.execute(sql`savepoint hold_insert`);
}

export async function undoHoldInsert(
  executor: DbExecutor = getDb(),
): Promise<void> {
  await executor.execute(sql`rollback to savepoint hold_insert`);
}

export async function beginBookingCancelAttempt(
  executor: DbExecutor = getDb(),
): Promise<void> {
  await executor.execute(sql`savepoint booking_cancel_attempt`);
}

export async function undoBookingCancelAttempt(
  executor: DbExecutor = getDb(),
): Promise<void> {
  await executor.execute(sql`rollback to savepoint booking_cancel_attempt`);
}

export async function lockBookingStatus(
  bookingId: string,
  executor: DbExecutor = getDb(),
): Promise<{ id: string; status: BookingStatus; startsAt: Date } | undefined> {
  const [row] = await executor
    .select({
      id: bookings.id,
      status: bookings.status,
      startsAt: bookings.startsAt,
    })
    .from(bookings)
    .where(eq(bookings.id, bookingId))
    .for("update", { of: bookings });

  return row;
}

export async function markConfirmedBookingCancelled(
  bookingId: string,
  now: Date,
  executor: DbExecutor = getDb(),
): Promise<boolean> {
  const rows = await executor
    .update(bookings)
    .set({
      status: "cancelled",
      holdExpiresAt: null,
      updatedAt: now,
    })
    .where(and(eq(bookings.id, bookingId), eq(bookings.status, "confirmed")))
    .returning({ id: bookings.id });

  return rows.length === 1;
}

export type OwnerBookingListFilter = {
  startsAtFrom: Date;
  startsAtBefore: Date;
  status?: BookingStatus;
  limit: number;
  offset: number;
};

// List rows carry customerName only: customerEmail, customerPhone and holdToken are omitted at the
// SQL boundary so list views cannot leak contact details by accident.
export type OwnerBookingListRow = {
  id: string;
  serviceId: string;
  serviceName: string;
  durationMinutes: number;
  servicePrice: number;
  serviceCurrency: string;
  startsAt: Date;
  endsAt: Date;
  status: BookingStatus;
  holdExpiresAt: Date | null;
  customerName: string | null;
  paymentId: string | null;
  paymentProvider: PaymentProvider | null;
  paymentStatus: PaymentStatus | null;
  paymentAmount: number | null;
  paymentCurrency: string | null;
  refundRequired: boolean;
  providerRefundId: string | null;
};

export type OwnerBookingDetailRow = {
  id: string;
  serviceId: string;
  serviceName: string;
  durationMinutes: number;
  bufferMinutes: number;
  servicePrice: number;
  serviceCurrency: string;
  startsAt: Date;
  endsAt: Date;
  status: BookingStatus;
  holdExpiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  customerName: string | null;
  customerEmail: string | null;
  customerPhone: string | null;
  internalNotes: string | null;
  paymentId: string | null;
  paymentProvider: PaymentProvider | null;
  paymentStatus: PaymentStatus | null;
  paymentOrderId: string | null;
  paymentReferenceId: string | null;
  providerRefundId: string | null;
  paymentAmount: number | null;
  paymentCurrency: string | null;
  refundRequired: boolean;
  refundAttempt: number | null;
};

function ownerBookingsWhere(filter: {
  startsAtFrom: Date;
  startsAtBefore: Date;
  status?: BookingStatus;
}) {
  return and(
    gte(bookings.startsAt, filter.startsAtFrom),
    lt(bookings.startsAt, filter.startsAtBefore),
    filter.status !== undefined
      ? eq(bookings.status, filter.status)
      : undefined,
  );
}

export async function listOwnerBookingsPage(
  filter: OwnerBookingListFilter,
  executor: DbExecutor = getDb(),
): Promise<OwnerBookingListRow[]> {
  return executor
    .select({
      id: bookings.id,
      serviceId: bookings.serviceId,
      serviceName: services.name,
      durationMinutes: services.durationMinutes,
      servicePrice: services.price,
      serviceCurrency: services.currency,
      startsAt: bookings.startsAt,
      endsAt: bookings.endsAt,
      status: bookings.status,
      holdExpiresAt: bookings.holdExpiresAt,
      customerName: bookings.customerName,
      paymentId: payments.id,
      paymentProvider: payments.provider,
      paymentStatus: payments.status,
      paymentAmount: payments.amount,
      paymentCurrency: payments.currency,
      refundRequired: sql<boolean>`coalesce(${payments.refundRequired}, false)`,
      providerRefundId: payments.providerRefundId,
    })
    .from(bookings)
    .innerJoin(services, eq(bookings.serviceId, services.id))
    .leftJoin(
      payments,
      and(
        eq(payments.bookingId, bookings.id),
        sql`${payments.status} <> 'failed'`,
      ),
    )
    .where(ownerBookingsWhere(filter))
    .orderBy(desc(bookings.startsAt), desc(bookings.id))
    .limit(filter.limit)
    .offset(filter.offset);
}

export async function countOwnerBookings(
  filter: {
    startsAtFrom: Date;
    startsAtBefore: Date;
    status?: BookingStatus;
  },
  executor: DbExecutor = getDb(),
): Promise<number> {
  const [row] = await executor
    .select({ total: sql<number>`count(*)::int` })
    .from(bookings)
    .where(ownerBookingsWhere(filter));

  return row?.total ?? 0;
}

export async function getOwnerBookingDetailRow(
  bookingId: string,
  executor: DbExecutor = getDb(),
): Promise<OwnerBookingDetailRow | undefined> {
  const [row] = await executor
    .select({
      id: bookings.id,
      serviceId: bookings.serviceId,
      serviceName: services.name,
      durationMinutes: services.durationMinutes,
      bufferMinutes: services.bufferMinutes,
      servicePrice: services.price,
      serviceCurrency: services.currency,
      startsAt: bookings.startsAt,
      endsAt: bookings.endsAt,
      status: bookings.status,
      holdExpiresAt: bookings.holdExpiresAt,
      createdAt: bookings.createdAt,
      updatedAt: bookings.updatedAt,
      customerName: bookings.customerName,
      customerEmail: bookings.customerEmail,
      customerPhone: bookings.customerPhone,
      internalNotes: bookings.internalNotes,
      paymentId: payments.id,
      paymentProvider: payments.provider,
      paymentStatus: payments.status,
      paymentOrderId: payments.providerOrderId,
      paymentReferenceId: payments.providerPaymentId,
      providerRefundId: payments.providerRefundId,
      paymentAmount: payments.amount,
      paymentCurrency: payments.currency,
      refundRequired: sql<boolean>`coalesce(${payments.refundRequired}, false)`,
      refundAttempt: payments.refundAttempt,
    })
    .from(bookings)
    .innerJoin(services, eq(bookings.serviceId, services.id))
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

export type CapturedRevenueByCurrency = {
  currency: string;
  totalMinorUnits: number;
  count: number;
};

export type OwnerPaymentsOverviewRow = {
  capturedByCurrency: CapturedRevenueByCurrency[];
  capturedCount: number;
  pendingRefundsCount: number;
  stuckCreatedCount: number;
  refundsNeedingRetryCount: number;
};

// Single-statement SQL aggregate for the /dashboard financial & exception overview strip.
export async function summarizeOwnerPaymentsOverview(
  now: Date = new Date(),
  executor: DbExecutor = getDb(),
): Promise<OwnerPaymentsOverviewRow> {
  const stuckBefore = new Date(now.getTime() - 30 * 60_000);
  const result = await executor.execute(sql`
    WITH counts AS (
      SELECT
        count(*) FILTER (
          WHERE ${payments.status} = 'captured'
            AND ${payments.refundRequired} = false
        )::int AS captured_count,
        count(*) FILTER (
          WHERE ${payments.status} = 'captured'
            AND ${payments.refundRequired} = true
        )::int AS pending_refunds_count,
        count(*) FILTER (
          WHERE ${payments.status} = 'created'
            AND (
              ${payments.attentionFlaggedAt} IS NOT NULL
              OR ${payments.createdAt} <= ${stuckBefore}
            )
        )::int AS stuck_created_count,
        count(*) FILTER (
          WHERE ${payments.status} = 'captured'
            AND ${payments.refundRequired} = true
            AND ${payments.providerRefundId} IS NULL
        )::int AS refunds_needing_retry_count
      FROM ${payments}
    ),
    by_currency AS (
      SELECT
        trim(${payments.currency}) AS currency,
        coalesce(sum(${payments.amount}), 0)::bigint AS total_minor_units,
        count(*)::int AS captured_rows
      FROM ${payments}
      WHERE ${payments.status} = 'captured'
        AND ${payments.refundRequired} = false
      GROUP BY trim(${payments.currency})
      ORDER BY trim(${payments.currency}) ASC
    )
    SELECT
      counts.captured_count,
      counts.pending_refunds_count,
      counts.stuck_created_count,
      counts.refunds_needing_retry_count,
      coalesce(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'currency', by_currency.currency,
              'totalMinorUnits', by_currency.total_minor_units::bigint,
              'count', by_currency.captured_rows
            )
          )
          FROM by_currency
        ),
        '[]'::jsonb
      ) AS captured_by_currency
    FROM counts
  `);

  const raw = (result.rows[0] ?? {}) as Record<string, unknown>;
  const rawCurrencies = Array.isArray(raw.captured_by_currency)
    ? raw.captured_by_currency
    : typeof raw.captured_by_currency === "string"
      ? (JSON.parse(raw.captured_by_currency) as unknown[])
      : [];

  const capturedByCurrency: CapturedRevenueByCurrency[] = rawCurrencies.map(
    (entry) => {
      const obj = entry as Record<string, unknown>;
      return {
        currency: String(obj.currency ?? "")
          .trim()
          .toUpperCase(),
        totalMinorUnits: Number(obj.totalMinorUnits ?? 0),
        count: Number(obj.count ?? 0),
      };
    },
  );

  return {
    capturedByCurrency,
    capturedCount: Number(raw.captured_count ?? 0),
    pendingRefundsCount: Number(raw.pending_refunds_count ?? 0),
    stuckCreatedCount: Number(raw.stuck_created_count ?? 0),
    refundsNeedingRetryCount: Number(raw.refunds_needing_retry_count ?? 0),
  };
}

export async function listOwnerBookingsForExport(
  filter: {
    startsAtFrom: Date;
    startsAtBefore: Date;
    status?: BookingStatus;
  },
  executor: DbExecutor = getDb(),
): Promise<OwnerBookingListRow[]> {
  return executor
    .select({
      id: bookings.id,
      serviceId: bookings.serviceId,
      serviceName: services.name,
      durationMinutes: services.durationMinutes,
      servicePrice: services.price,
      serviceCurrency: services.currency,
      startsAt: bookings.startsAt,
      endsAt: bookings.endsAt,
      status: bookings.status,
      holdExpiresAt: bookings.holdExpiresAt,
      customerName: bookings.customerName,
      paymentId: payments.id,
      paymentProvider: payments.provider,
      paymentStatus: payments.status,
      paymentAmount: payments.amount,
      paymentCurrency: payments.currency,
      refundRequired: sql<boolean>`coalesce(${payments.refundRequired}, false)`,
      providerRefundId: payments.providerRefundId,
    })
    .from(bookings)
    .innerJoin(services, eq(bookings.serviceId, services.id))
    .leftJoin(
      payments,
      and(
        eq(payments.bookingId, bookings.id),
        sql`${payments.status} <> 'failed'`,
      ),
    )
    .where(ownerBookingsWhere(filter))
    .orderBy(asc(bookings.startsAt), asc(bookings.id));
}

export type NewConfirmedOwnerBooking = {
  serviceId: string;
  startsAt: Date;
  endsAt: Date;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  internalNotes: string | null;
};

export async function insertConfirmedOwnerBooking(
  input: NewConfirmedOwnerBooking,
  executor: DbExecutor = getDb(),
): Promise<BookingRow> {
  try {
    const rows = await executor
      .insert(bookings)
      .values({
        serviceId: input.serviceId,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        status: "confirmed",
        holdExpiresAt: null,
        holdToken: null,
        customerName: input.customerName,
        customerEmail: input.customerEmail,
        customerPhone: input.customerPhone,
        internalNotes: input.internalNotes,
      })
      .returning();

    return insertedRow(rows, "owner confirmed booking insert");
  } catch (error) {
    throw classifyWriteError(error);
  }
}

export async function updateConfirmedBookingWindow(
  options: {
    bookingId: string;
    startsAt: Date;
    endsAt: Date;
    now: Date;
  },
  executor: DbExecutor = getDb(),
): Promise<BookingRow | undefined> {
  try {
    const [row] = await executor
      .update(bookings)
      .set({
        startsAt: options.startsAt,
        endsAt: options.endsAt,
        updatedAt: options.now,
      })
      .where(
        and(
          eq(bookings.id, options.bookingId),
          eq(bookings.status, "confirmed"),
        ),
      )
      .returning();

    return row;
  } catch (error) {
    throw classifyWriteError(error);
  }
}

export async function updateBookingInternalNotes(
  bookingId: string,
  internalNotes: string | null,
  now: Date,
  executor: DbExecutor = getDb(),
): Promise<BookingRow | undefined> {
  const [row] = await executor
    .update(bookings)
    .set({
      internalNotes,
      updatedAt: now,
    })
    .where(eq(bookings.id, bookingId))
    .returning();

  return row;
}

export async function deleteUnpaidExpiredBooking(
  bookingId: string,
  executor: DbExecutor = getDb(),
): Promise<boolean> {
  const result = await executor.execute(sql`
    DELETE FROM ${bookings} AS b
    WHERE b.id = ${bookingId}
      AND b.status = 'expired'
      AND NOT EXISTS (
        SELECT 1 FROM ${payments} AS p WHERE p.booking_id = b.id
      )
    RETURNING b.id
  `);

  return result.rows.length > 0;
}

export type OwnerWindowAnalyticsRow = {
  startsAt: Date;
  status: BookingStatus;
  serviceId: string;
  serviceName: string;
  settledAmount: number;
  settledCurrency: string | null;
};

// Strictly PII-free projection for dashboard charts across a UTC window.
export async function listOwnerWindowAnalyticsRows(
  filter: {
    startsAtFrom: Date;
    startsAtBefore: Date;
  },
  executor: DbExecutor = getDb(),
): Promise<OwnerWindowAnalyticsRow[]> {
  return executor
    .select({
      startsAt: bookings.startsAt,
      status: bookings.status,
      serviceId: bookings.serviceId,
      serviceName: services.name,
      settledAmount: sql<number>`CASE WHEN ${payments.status} = 'captured' AND ${payments.refundRequired} = false THEN ${payments.amount} ELSE 0 END`,
      settledCurrency: sql<
        string | null
      >`CASE WHEN ${payments.status} = 'captured' AND ${payments.refundRequired} = false THEN ${payments.currency} ELSE NULL END`,
    })
    .from(bookings)
    .innerJoin(services, eq(services.id, bookings.serviceId))
    .leftJoin(payments, eq(payments.bookingId, bookings.id))
    .where(
      and(
        gte(bookings.startsAt, filter.startsAtFrom),
        lt(bookings.startsAt, filter.startsAtBefore),
      ),
    )
    .orderBy(asc(bookings.startsAt));
}

export async function purgeUnpaidExpiredBookings(
  executor: DbExecutor = getDb(),
): Promise<number> {
  const result = await executor.execute(sql`
    DELETE FROM ${bookings} AS b
    WHERE b.status = 'expired'
      AND NOT EXISTS (
        SELECT 1 FROM ${payments} AS p WHERE p.booking_id = b.id
      )
    RETURNING b.id
  `);

  return result.rows.length;
}
