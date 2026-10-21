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
