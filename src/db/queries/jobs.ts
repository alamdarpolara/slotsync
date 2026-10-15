import { sql } from "drizzle-orm";

import { HOLD_MINUTES } from "@/config/booking";
import {
  HOLD_SWEEP_ADVISORY_LOCK_KEY,
  HOLD_SWEEP_ADVISORY_LOCK_NAMESPACE,
} from "@/config/jobs";
import { getDb, getPool, type DbExecutor } from "@/db";
import { bookings, payments, webhookEvents } from "@/db/schema";

import { expireStaleHolds } from "./bookings";
import { pruneExpiredRateLimitBuckets } from "./rate-limits";

export type PaymentAttentionReason =
  "hold_ended_order_unpaid" | "hold_ended_order_unclaimed";

export type FlaggedStuckPayment = {
  paymentId: string;
  bookingId: string;
  provider: (typeof payments.$inferSelect)["provider"];
  hasProviderOrder: boolean;
  reason: PaymentAttentionReason;
  createdAt: Date;
  flaggedAt: Date;
};

export type FlaggedStrandedWebhook = {
  webhookEventId: string;
  provider: (typeof webhookEvents.$inferSelect)["provider"];
  eventType: string;
  bookingId: string | null;
  createdAt: Date;
  processedAt: Date;
};

// Non-blocking advisory transaction lock so concurrent instances do not contend on expireStaleHolds.
export async function tryExpireStaleHoldsWithAdvisoryLock(
  now: Date,
): Promise<{ acquiredLock: boolean; expiredCount: number }> {
  return getDb().transaction(async (executor) => {
    const lockResult = await executor.execute(
      sql`SELECT pg_try_advisory_xact_lock(${HOLD_SWEEP_ADVISORY_LOCK_NAMESPACE}, ${HOLD_SWEEP_ADVISORY_LOCK_KEY}) AS acquired`,
    );
    const acquired = Boolean(
      (lockResult.rows[0] as { acquired?: unknown } | undefined)?.acquired,
    );
    if (!acquired) {
      return { acquiredLock: false, expiredCount: 0 };
    }

    const expiredCount = await expireStaleHolds(now, executor);
    await pruneExpiredRateLimitBuckets(
      new Date(now.getTime() - HOLD_MINUTES * 60_000),
      executor,
    );
    return { acquiredLock: true, expiredCount };
  });
}

// Non-blocking session-scoped advisory lease for sweeps that coordinate external provider calls
// without holding an open database transaction across network I/O.
export async function withSweepAdvisoryLock<T>(
  lockKey: number,
  work: () => Promise<T>,
): Promise<{ acquiredLock: true; value: T } | { acquiredLock: false }> {
  const client = await getPool().connect();
  let acquired = false;
  let unlockFailed = false;

  try {
    const res = await client.query<{ acquired?: boolean }>(
      "SELECT pg_try_advisory_lock($1, $2) AS acquired",
      [HOLD_SWEEP_ADVISORY_LOCK_NAMESPACE, lockKey],
    );
    acquired = Boolean(res.rows[0]?.acquired);

    if (!acquired) {
      return { acquiredLock: false };
    }

    const value = await work();
    return { acquiredLock: true, value };
  } finally {
    if (acquired) {
      try {
        await client.query("SELECT pg_advisory_unlock($1, $2)", [
          HOLD_SWEEP_ADVISORY_LOCK_NAMESPACE,
          lockKey,
        ]);
      } catch {
        unlockFailed = true;
      }
    }
    // Destroy the connection if unlocking failed so a session lock can never remain pooled.
    client.release(unlockFailed);
  }
}

// Flag stuck status='created' payments past the 30-minute Checkout window whose hold has ended.
// Never confirms bookings and never transitions payment status away from 'created'.
export async function flagStuckCreatedPayments(
  options: {
    now: Date;
    createdBefore: Date;
    limit: number;
  },
  executor: DbExecutor = getDb(),
): Promise<FlaggedStuckPayment[]> {
  const { now, createdBefore, limit } = options;

  const result = await executor.execute(sql`
    WITH candidate AS (
      SELECT p.id
      FROM ${payments} AS p
      INNER JOIN ${bookings} AS b ON b.id = p.booking_id
      WHERE p.status = 'created'
        AND p.attention_flagged_at IS NULL
        AND p.created_at <= ${createdBefore}
        AND (
          b.status IN ('expired', 'cancelled')
          OR (b.status = 'pending' AND b.hold_expires_at <= ${now})
        )
      ORDER BY p.created_at ASC, p.id ASC
      LIMIT ${limit}
      FOR UPDATE OF p SKIP LOCKED
    )
    UPDATE ${payments} AS p
    SET attention_flagged_at = ${now},
        attention_reason = CASE
          WHEN p.provider_order_id IS NULL THEN 'hold_ended_order_unclaimed'
          ELSE 'hold_ended_order_unpaid'
        END,
        updated_at = ${now}
    FROM candidate
    WHERE p.id = candidate.id
    RETURNING
      p.id AS payment_id,
      p.booking_id,
      p.provider,
      p.provider_order_id,
