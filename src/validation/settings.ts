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
  .min(1, "Must have a business name")
  .max(120, "Must be 120 characters or fewer");

export const businessTaglineSchema = z
  .string({ error: "Must be text" })
  .trim()
  .max(160, "Must be 160 characters or fewer");

export const optionalContactEmailSchema = z
  .string({ error: "Must be an email address or empty" })
  .trim()
  .max(160, "Must be 160 characters or fewer")
  .refine((val) => val.length === 0 || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val), {
    error: "Must be a valid email address",
  });

export const optionalContactPhoneSchema = z
  .string({ error: "Must be a phone number or empty" })
  .trim()
  .max(32, "Must be 32 characters or fewer")
  .refine((val) => val.length === 0 || /^[+\d()\-\s]{6,32}$/.test(val), {
    error: "Must contain only digits, +, spaces, dashes, or parentheses",
  });

export const studioLocationTextSchema = z
  .string({ error: "Must be text" })
  .trim()
  .max(160, "Must be 160 characters or fewer");

export const bookingBannerTextSchema = z
  .string({ error: "Must be text" })
  .trim()
  .max(240, "Must be 240 characters or fewer");

export const studioClosureMessageSchema = z
  .string({ error: "Must be text" })
  .trim()
  .max(240, "Must be 240 characters or fewer");

export const businessTimezoneSchema = z
  .string({ error: "Must be a recognised IANA timezone, such as Asia/Kolkata" })
  .trim()
  .min(1, "Must be a recognised IANA timezone, such as Asia/Kolkata")
  .refine(isKnownTimezone, {
    error: "Must be a recognised IANA timezone, such as Asia/Kolkata",
  });

export const slotIntervalMinutesSchema = z
  .number({ error: "Must be a whole number of minutes" })
  .int("Must be a whole number of minutes")
  .min(
    MIN_SLOT_INTERVAL_MINUTES,
    `Must be at least ${MIN_SLOT_INTERVAL_MINUTES} minutes`,
  )
  .max(
    MAX_SLOT_INTERVAL_MINUTES,
    `Must be ${MAX_SLOT_INTERVAL_MINUTES} minutes or fewer`,
  );

export const holdMinutesSchema = z
  .number({ error: "Must be a whole number of minutes" })
  .int("Must be a whole number of minutes")
  .min(MIN_HOLD_MINUTES, `Must be at least ${MIN_HOLD_MINUTES} minutes`)
  .max(MAX_HOLD_MINUTES, `Must be ${MAX_HOLD_MINUTES} minutes or fewer`);

