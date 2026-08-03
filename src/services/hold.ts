import { HOLD_MINUTES } from "@/config/booking";
import { env } from "@/config/env";
import { getDb } from "@/db";
import { DbConflictError } from "@/db/errors";
import { logger } from "@/lib/logger";
import {
  beginHoldInsert,
  cancelLiveHold,
  expireStaleHolds,
  getBookingStatus,
  findPendingHoldByToken,
  getHoldPageRow,
  insertHold,
  readWidestBufferMinutes,
  takeHoldLocks,
  undoHoldInsert,
  type BookingRow,
  type BookingStatus,
  type HoldPageRow,
} from "@/db/queries/bookings";
