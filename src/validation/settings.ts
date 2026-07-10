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

export const minBookingNoticeMinutesSchema = z
  .number({ error: "Must be a whole number of minutes" })
  .int("Must be a whole number of minutes")
  .min(0, "Must be 0 minutes or more")
  .max(
    MAX_BOOKING_NOTICE_MINUTES,
    `Must be ${MAX_BOOKING_NOTICE_MINUTES} minutes (7 days) or fewer`,
  );

export const maxBookingHorizonDaysSchema = z
  .number({ error: "Must be a whole number of days" })
  .int("Must be a whole number of days")
  .min(
    MIN_BOOKING_HORIZON_DAYS,
    `Must be at least ${MIN_BOOKING_HORIZON_DAYS} days`,
  )
  .max(
    MAX_BOOKING_HORIZON_DAYS,
    `Must be ${MAX_BOOKING_HORIZON_DAYS} days or fewer`,
  );

export const paymentRegionSchema = z.enum(PAYMENT_REGIONS, {
  error: "Must choose India or Worldwide",
});

export const defaultClockFormatSchema = z.enum(CLOCK_FORMATS, {
  error: "Must choose 24h or 12h",
});

export const cancellationPolicyTextSchema = z
  .string({ error: "Must be text" })
  .trim()
  .max(280, "Must be 280 characters or fewer");

export const updateBusinessSettingsSchema = z.object({
  businessName: businessNameSchema,
  businessTagline: businessTaglineSchema.optional(),
  contactEmail: optionalContactEmailSchema.optional(),
  contactPhone: optionalContactPhoneSchema.optional(),
  studioLocationText: studioLocationTextSchema.optional(),
  bookingBannerText: bookingBannerTextSchema.optional(),
  studioClosed: z.boolean().optional(),
  studioClosureMessage: studioClosureMessageSchema.optional(),
  timezone: businessTimezoneSchema,
  paymentRegion: paymentRegionSchema.optional(),
  defaultClockFormat: defaultClockFormatSchema.optional(),
  slotIntervalMinutes: slotIntervalMinutesSchema,
  holdMinutes: holdMinutesSchema,
  minBookingNoticeMinutes: minBookingNoticeMinutesSchema.optional(),
  maxBookingHorizonDays: maxBookingHorizonDaysSchema.optional(),
  showBookingInsights: z.boolean().optional(),
  showVisitorTimezoneToggle: z.boolean().optional(),
  emailRemindersEnabled: z.boolean().optional(),
  whatsappRemindersEnabled: z.boolean().optional(),
  cancellationPolicyText: cancellationPolicyTextSchema.optional(),
  confirmBookedServiceCurrencyChange: z.boolean().optional(),
});

export type UpdateBusinessSettingsInput = z.infer<
  typeof updateBusinessSettingsSchema
>;
