import { and, count, lte, ne, sql } from "drizzle-orm";

import { getDb, type DbExecutor } from "@/db";
import { rateLimitBuckets } from "@/db/schema";

export type ConsumedRateLimitRow = {
  windowStartedAt: Date;
  count: number;
};

