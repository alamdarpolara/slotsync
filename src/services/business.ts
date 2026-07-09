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

export type BusinessContext =
  | {
      ok: true;
      settings: {
        businessName: string;
        businessTagline: string;
        contactEmail: string;
        contactPhone: string;
        studioLocationText: string;
        bookingBannerText: string;
        studioClosed: boolean;
        studioClosureMessage: string;
        timezone: string;
        paymentRegion: PaymentRegion;
        defaultClockFormat: ClockFormat;
        slotIntervalMinutes: number;
        holdMinutes: number;
        minBookingNoticeMinutes: number;
        maxBookingHorizonDays: number;
        showBookingInsights: boolean;
        showVisitorTimezoneToggle: boolean;
        emailRemindersEnabled: boolean;
        whatsappRemindersEnabled: boolean;
        cancellationPolicyText: string;
      };
    }
  | {
      ok: false;
      issues: ValidationIssue[];
    };

export async function readBusinessContext(
  executor?: DbExecutor,
): Promise<BusinessContext> {
  const settings = await readBusinessSettings(executor);

  if (!settings) {
    return {
      ok: false,
      issues: [
        issue("", "settings_missing", "The business has not been set up yet"),
      ],
    };
  }

  if (!isKnownTimezone(settings.timezone)) {
    return {
      ok: false,
      issues: [
        issue(
          "",
          "timezone_unknown",
          "The stored business timezone is not recognised",
        ),
      ],
    };
  }

  const clockFormat: ClockFormat =
    settings.defaultClockFormat === "12h" ? "12h" : "24h";

  return {
    ok: true,
    settings: {
      businessName: settings.businessName,
      businessTagline: settings.businessTagline ?? "",
      contactEmail: settings.contactEmail ?? "",
      contactPhone: settings.contactPhone ?? "",
      studioLocationText: settings.studioLocationText ?? "",
      bookingBannerText: settings.bookingBannerText ?? "",
      studioClosed: settings.studioClosed ?? false,
      studioClosureMessage: settings.studioClosureMessage ?? "",
      timezone: settings.timezone,
      paymentRegion: settings.paymentRegion,
      defaultClockFormat: clockFormat,
      slotIntervalMinutes: settings.slotIntervalMinutes,
      holdMinutes:
        Number.isInteger(settings.holdMinutes) && settings.holdMinutes > 0
          ? settings.holdMinutes
          : HOLD_MINUTES,
      minBookingNoticeMinutes:
        Number.isInteger(settings.minBookingNoticeMinutes) &&
        settings.minBookingNoticeMinutes >= 0
          ? settings.minBookingNoticeMinutes
          : DEFAULT_MIN_BOOKING_NOTICE_MINUTES,
      maxBookingHorizonDays:
        Number.isInteger(settings.maxBookingHorizonDays) &&
        settings.maxBookingHorizonDays >= 7
          ? settings.maxBookingHorizonDays
          : DEFAULT_MAX_BOOKING_HORIZON_DAYS,
      showBookingInsights: settings.showBookingInsights ?? true,
      showVisitorTimezoneToggle: settings.showVisitorTimezoneToggle ?? true,
      emailRemindersEnabled: settings.emailRemindersEnabled ?? true,
      whatsappRemindersEnabled: settings.whatsappRemindersEnabled ?? true,
      cancellationPolicyText: settings.cancellationPolicyText ?? "",
    },
  };
}
