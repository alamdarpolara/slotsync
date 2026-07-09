import {
  DEFAULT_MAX_BOOKING_HORIZON_DAYS,
  DEFAULT_MIN_BOOKING_NOTICE_MINUTES,
  HOLD_MINUTES,
  inferPaymentRegionFromCurrencies,
  resolveServiceCurrencyForRegion,
  type ClockFormat,
  type PaymentRegion,
} from "@/config/booking";
import {
  readInAppSchedulerGate,
  readIntegrationStatusSummary,
  type IntegrationStatusSummary,
} from "@/config/env";
import { getDb } from "@/db";
import {
  listTimedExceptionBlocks,
  replaceTimedExceptionBlocks,
  type DateExceptionRow,
} from "@/db/queries/availability";
