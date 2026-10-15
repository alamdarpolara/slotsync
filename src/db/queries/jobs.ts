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

