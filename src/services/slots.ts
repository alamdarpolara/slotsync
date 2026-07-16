import { getDb, type DbExecutor } from "@/db";
import {
  listExceptionBlocksOn,
  listWeeklyHours,
} from "@/db/queries/availability";
import { expireStaleHolds, listBlockingBookings } from "@/db/queries/bookings";
import { getService } from "@/db/queries/services";
import { weekdayOf } from "@/lib/dates";
import { logger } from "@/lib/logger";
import { rangesOverlap, shiftByMinutes } from "@/lib/ranges";
import {
  issue,
  parseWith,
  rejected,
  slotsQuerySchema,
  success,
  type SlotsQuery,
  type ValidationResult,
} from "@/validation";
