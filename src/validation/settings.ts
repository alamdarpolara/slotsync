import * as z from "zod";

import { CLOCK_FORMATS, PAYMENT_REGIONS } from "@/config/booking";
import { isKnownTimezone } from "@/lib/format";

export const MIN_SLOT_INTERVAL_MINUTES = 5;
export const MAX_SLOT_INTERVAL_MINUTES = 180;
export const MIN_HOLD_MINUTES = 5;
export const MAX_HOLD_MINUTES = 60;
export const MAX_BOOKING_NOTICE_MINUTES = 10_080;
export const MIN_BOOKING_HORIZON_DAYS = 7;
export const MAX_BOOKING_HORIZON_DAYS = 365;

export const businessNameSchema = z
  .string({ error: "Must have a business name" })
  .trim()
