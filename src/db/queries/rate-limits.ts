import { and, count, lte, ne, sql } from "drizzle-orm";

import { getDb, type DbExecutor } from "@/db";
import { rateLimitBuckets } from "@/db/schema";

export type ConsumedRateLimitRow = {
  windowStartedAt: Date;
  count: number;
};

// Prunes expired windows for other keys, then atomically upserts the target key's window counter.
// Refused requests cap `count` at `limit + 1` and never move `window_started_at`.
export async function consumeRateLimitBucket(
  options: {
    key: string;
    now: Date;
    expiredAtOrBefore: Date;
    limit: number;
  },
  executor: DbExecutor = getDb(),
): Promise<ConsumedRateLimitRow> {
  const { key, now, expiredAtOrBefore, limit } = options;

  await executor
    .delete(rateLimitBuckets)
    .where(
      and(
        lte(rateLimitBuckets.windowStartedAt, expiredAtOrBefore),
        ne(rateLimitBuckets.key, key),
      ),
    );

  const result = await executor.execute(sql`
    INSERT INTO ${rateLimitBuckets} (key, window_started_at, count)
    VALUES (${key}, ${now}, 1)
    ON CONFLICT (key) DO UPDATE
    SET
      window_started_at = CASE
        WHEN ${rateLimitBuckets}.window_started_at <= ${expiredAtOrBefore} THEN ${now}
        ELSE ${rateLimitBuckets}.window_started_at
      END,
      count = CASE
        WHEN ${rateLimitBuckets}.window_started_at <= ${expiredAtOrBefore} THEN 1
        WHEN ${rateLimitBuckets}.count <= ${limit} THEN ${rateLimitBuckets}.count + 1
        ELSE ${rateLimitBuckets}.count
      END
    RETURNING window_started_at, count
  `);

  const row = result.rows[0] as
    { window_started_at: string | Date; count: number } | undefined;
  if (!row) {
    throw new Error("rate_limit_buckets upsert returned no row");
  }

  return {
    windowStartedAt: new Date(row.window_started_at),
    count: Number(row.count),
  };
}

export async function countRateLimitBuckets(
  executor: DbExecutor = getDb(),
): Promise<number> {
  const [row] = await executor
    .select({ value: count() })
    .from(rateLimitBuckets);
  return Number(row?.value ?? 0);
}

export async function clearRateLimitBuckets(
  executor: DbExecutor = getDb(),
): Promise<void> {
  await executor.delete(rateLimitBuckets);
}

export async function pruneExpiredRateLimitBuckets(
  expiredAtOrBefore: Date,
  executor: DbExecutor = getDb(),
): Promise<number> {
  const removed = await executor
    .delete(rateLimitBuckets)
    .where(lte(rateLimitBuckets.windowStartedAt, expiredAtOrBefore))
    .returning({ key: rateLimitBuckets.key });

  return removed.length;
}
