import {
  DEFAULT_MAX_BOOKING_HORIZON_DAYS,
  DEFAULT_MIN_BOOKING_NOTICE_MINUTES,
  HOLD_MINUTES,
  type ClockFormat,
  type PaymentRegion,
} from "@/config/booking";
import type { DbExecutor } from "@/db";
import { readBusinessSettings } from "@/db/queries/settings";
import { issue, type ValidationIssue } from "@/validation";

import { isKnownTimezone } from "./time";

