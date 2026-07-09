import { eq } from "drizzle-orm";

import type { ClockFormat, PaymentRegion } from "@/config/booking";
import { getDb, type DbExecutor } from "@/db";
import {
  ensureSchemaMigrated,
  isUndefinedSchemaError,
} from "@/db/auto-migrate";
import { classifyWriteError, insertedRow } from "@/db/errors";
import { businessSettings } from "@/db/schema";

export type BusinessSettingsRow = typeof businessSettings.$inferSelect;

