import { HOLD_MINUTES } from "@/config/booking";
import {
  clearRateLimitBuckets,
  consumeRateLimitBucket,
  countRateLimitBuckets,
} from "@/db/queries/rate-limits";

// The three write classes sharing the PostgreSQL rate-limit store: public holds, public order creation,
// and authenticated owner dashboard actions.
export type RateLimitRouteClass = "hold" | "order" | "owner";

export const RATE_LIMIT_MAX_REQUESTS = 20;

export const OWNER_RATE_LIMIT_MAX_REQUESTS = 60;

export const RATE_LIMIT_WINDOW_MS = HOLD_MINUTES * 60_000;

export const SHARED_RATE_LIMIT_KEY = "shared";

export function clientAddressFor(header: Headers): string | null {
  const forwarded = header.get("x-forwarded-for");

  if (forwarded !== null) {
    const first = forwarded.split(",")[0]?.trim();

    if (first !== undefined && first !== "") {
      return first;
    }
  }

  const real = header.get("x-real-ip")?.trim();

  return real === undefined || real === "" ? null : real;
}

export function rateLimitKeyFor(
  header: Headers,
  routeClass: RateLimitRouteClass,
): string {
  return `${clientAddressFor(header) ?? SHARED_RATE_LIMIT_KEY}:${routeClass}`;
}

export type RateLimitVerdict =
  { status: "allowed" } | { status: "limited"; retryAfterMs: number };

export async function takeRequest(
  key: string,
  now: number = Date.now(),
  limit: number = RATE_LIMIT_MAX_REQUESTS,
): Promise<RateLimitVerdict> {
  const nowDate = new Date(now);
  const expiredAtOrBefore = new Date(now - RATE_LIMIT_WINDOW_MS);

  const row = await consumeRateLimitBucket({
    key,
    now: nowDate,
    expiredAtOrBefore,
    limit,
  });

  if (row.count > limit) {
    return {
      status: "limited",
      retryAfterMs: row.windowStartedAt.getTime() + RATE_LIMIT_WINDOW_MS - now,
    };
  }

  return { status: "allowed" };
}

export async function rateLimitBucketCount(): Promise<number> {
  return countRateLimitBuckets();
}

export async function resetRateLimits(): Promise<void> {
  await clearRateLimitBuckets();
}
