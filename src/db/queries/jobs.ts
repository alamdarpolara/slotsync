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

