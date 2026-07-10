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
import {
  listServices,
  listServicesWithLedgerActivity,
  updateServiceCurrency,
  type ServiceLedgerActivityRow,
} from "@/db/queries/services";
import { getSettings, upsertSettings } from "@/db/queries/settings";
import { isKnownTimezone, supportedTimezones } from "@/lib/format";
import {
  issue,
  parseWith,
  rejected,
  success,
  updateBusinessSettingsSchema,
  type ValidationResult,
} from "@/validation";

import {
  isInAppSchedulerRunning,
  runScheduledSweeps,
  type ScheduledSweepReport,
} from "./jobs";
import { localToUtc, todayIn, utcToLocal, zoneLabelFor } from "./time";

export type BusinessSettingsValues = {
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

export type SavedBusinessSettings = BusinessSettingsValues & {
  zoneLabel: string;
  updatedServicesCount: number;
};

export type IntegrationStatusItem = IntegrationStatusSummary;

export type BookedServiceRegionImpact = {
  count: number;
  serviceNames: string[];
};

export type OwnerSettingsRead = {
  configured: boolean;
  values: BusinessSettingsValues;
  zoneLabel: string | null;
  today: string | null;
  misalignedServicesCount: number;
  bookedServiceImpact: Record<PaymentRegion, BookedServiceRegionImpact>;
  timezones: readonly string[];
  integrations: IntegrationStatusItem[];
  scheduler: {
    inAppGateEnabled: boolean;
    inAppGateReason: string;
    inAppRunning: boolean;
  };
};

function computeBookedServiceImpact(
  ledgerServices: readonly ServiceLedgerActivityRow[],
): Record<PaymentRegion, BookedServiceRegionImpact> {
  const impactFor = (region: PaymentRegion): BookedServiceRegionImpact => {
    const affected = ledgerServices.filter(
      (svc) =>
        svc.hasBookingsOrPayments &&
        resolveServiceCurrencyForRegion(region, svc.currency) !==
          svc.currency.trim().toUpperCase(),
    );
    return {
      count: affected.length,
      serviceNames: affected.map((svc) => svc.name),
    };
  };

  return {
    india: impactFor("india"),
    worldwide: impactFor("worldwide"),
  };
}

export async function readOwnerSettings(
  options: { now?: Date } = {},
): Promise<OwnerSettingsRead> {
  const now = options.now ?? new Date();
  const [stored, allServices, ledgerServices] = await Promise.all([
    getSettings(),
    listServices({ activeOnly: false }),
    listServicesWithLedgerActivity(),
  ]);
  const gate = readInAppSchedulerGate();
  const bookedServiceImpact = computeBookedServiceImpact(ledgerServices);

  if (stored === undefined) {
    return {
      configured: false,
      values: {
        businessName: "",
        businessTagline: "",
        contactEmail: "",
        contactPhone: "",
        studioLocationText: "",
        bookingBannerText: "",
        studioClosed: false,
        studioClosureMessage: "",
        timezone: "UTC",
        paymentRegion: inferPaymentRegionFromCurrencies(
          allServices.map((svc) => svc.currency),
        ),
        defaultClockFormat: "24h",
        slotIntervalMinutes: 30,
        holdMinutes: HOLD_MINUTES,
        minBookingNoticeMinutes: DEFAULT_MIN_BOOKING_NOTICE_MINUTES,
        maxBookingHorizonDays: DEFAULT_MAX_BOOKING_HORIZON_DAYS,
        showBookingInsights: true,
        showVisitorTimezoneToggle: true,
        emailRemindersEnabled: true,
        whatsappRemindersEnabled: true,
        cancellationPolicyText: "",
      },
      zoneLabel: null,
      today: null,
      misalignedServicesCount: 0,
      bookedServiceImpact,
      timezones: supportedTimezones(),
      integrations: readIntegrationStatusSummary(),
      scheduler: {
        inAppGateEnabled: gate.enabled,
        inAppGateReason: gate.reason,
        inAppRunning: isInAppSchedulerRunning(),
      },
    };
  }

  const validZone = isKnownTimezone(stored.timezone);
  const today = validZone ? todayIn(stored.timezone, now) : null;
  const zoneLabel =
    validZone && today !== null ? zoneLabelFor(stored.timezone, today) : null;
  const holdMinutes =
    Number.isInteger(stored.holdMinutes) && stored.holdMinutes > 0
      ? stored.holdMinutes
      : HOLD_MINUTES;
  const misalignedServicesCount = allServices.filter(
    (svc) => svc.durationMinutes % stored.slotIntervalMinutes !== 0,
  ).length;
  const defaultClockFormat: ClockFormat =
    stored.defaultClockFormat === "12h" ? "12h" : "24h";

  return {
    configured: validZone,
    values: {
      businessName: stored.businessName,
      businessTagline: stored.businessTagline ?? "",
      contactEmail: stored.contactEmail ?? "",
      contactPhone: stored.contactPhone ?? "",
      studioLocationText: stored.studioLocationText ?? "",
      bookingBannerText: stored.bookingBannerText ?? "",
      studioClosed: stored.studioClosed ?? false,
      studioClosureMessage: stored.studioClosureMessage ?? "",
      timezone: stored.timezone,
      paymentRegion: stored.paymentRegion,
      defaultClockFormat,
      slotIntervalMinutes: stored.slotIntervalMinutes,
      holdMinutes,
      minBookingNoticeMinutes:
        stored.minBookingNoticeMinutes ?? DEFAULT_MIN_BOOKING_NOTICE_MINUTES,
      maxBookingHorizonDays:
        stored.maxBookingHorizonDays ?? DEFAULT_MAX_BOOKING_HORIZON_DAYS,
      showBookingInsights: stored.showBookingInsights ?? true,
      showVisitorTimezoneToggle: stored.showVisitorTimezoneToggle ?? true,
      emailRemindersEnabled: stored.emailRemindersEnabled ?? true,
      whatsappRemindersEnabled: stored.whatsappRemindersEnabled ?? true,
      cancellationPolicyText: stored.cancellationPolicyText ?? "",
    },
    zoneLabel,
    today,
    misalignedServicesCount,
    bookedServiceImpact,
    timezones: supportedTimezones(),
    integrations: readIntegrationStatusSummary(),
    scheduler: {
      inAppGateEnabled: gate.enabled,
      inAppGateReason: gate.reason,
      inAppRunning: isInAppSchedulerRunning(),
    },
  };
}

export async function saveBusinessSettings(
  input: unknown,
  options: { now?: Date } = {},
): Promise<ValidationResult<SavedBusinessSettings>> {
  const parsed = parseWith(updateBusinessSettingsSchema, input);

  if (!parsed.ok) {
    return parsed;
  }

  const now = options.now ?? new Date();

  return getDb().transaction(async (executor) => {
    const [existing, ledgerServices] = await Promise.all([
      getSettings(executor),
      listServicesWithLedgerActivity(executor),
    ]);

    const targetRegion: PaymentRegion =
      parsed.data.paymentRegion ??
      existing?.paymentRegion ??
      inferPaymentRegionFromCurrencies(
        ledgerServices.map((svc) => svc.currency),
      );

    let updatedServicesCount = 0;

    if (parsed.data.paymentRegion !== undefined) {
      const pendingChanges = ledgerServices
        .map((svc) => ({
          svc,
          nextCurrency: resolveServiceCurrencyForRegion(
            targetRegion,
            svc.currency,
          ),
        }))
        .filter(
          ({ svc, nextCurrency }) =>
            nextCurrency !== svc.currency.trim().toUpperCase(),
        );

      const bookedChanges = pendingChanges.filter(
        ({ svc }) => svc.hasBookingsOrPayments,
      );

      if (
        bookedChanges.length > 0 &&
        parsed.data.confirmBookedServiceCurrencyChange !== true
      ) {
        const names = bookedChanges
          .map(({ svc }) => `“${svc.name}”`)
          .join(", ");
        const verb =
          bookedChanges.length === 1 ? "already has" : "already have";

        return rejected(
          issue(
            "paymentRegion",
            "confirm_booked_service_currency_change",
            `Warning: ${names} ${verb} bookings or payments. Confirm before switching payment region so their currency is updated for future bookings while past payment records stay unchanged.`,
          ),
        );
      }

      for (const change of pendingChanges) {
        await updateServiceCurrency(
          change.svc.id,
          change.nextCurrency,
          executor,
        );
        updatedServicesCount += 1;
      }
    }

    if (
      existing !== undefined &&
      isKnownTimezone(existing.timezone) &&
      existing.timezone !== parsed.data.timezone
    ) {
      const timedExceptions = await listTimedExceptionBlocks(executor);

      if (timedExceptions.length > 0) {
        const reanchored: DateExceptionRow[] = [];

        for (const row of timedExceptions) {
          if (row.startsAt === null || row.endsAt === null) {
            continue;
          }

          const opensWall = utcToLocal(existing.timezone, row.startsAt);
          const closesWall = utcToLocal(existing.timezone, row.endsAt);

          if (opensWall.date !== row.date || closesWall.date !== row.date) {
            reanchored.push(row);
            continue;
          }

          const nextStart = localToUtc(
            parsed.data.timezone,
            row.date,
            opensWall.time,
          );
          const nextEnd = localToUtc(
            parsed.data.timezone,
            row.date,
            closesWall.time,
          );

          if (
            nextStart.status === "missing" ||
            nextEnd.status === "missing" ||
            nextEnd.instant <= nextStart.instant
          ) {
            return rejected(
              issue(
                "timezone",
                "exception_time_missing_in_timezone",
                `Custom exception hours on ${row.date} (${opensWall.time}–${closesWall.time}) do not occur cleanly in ${parsed.data.timezone}; adjust or remove that date exception before switching timezones.`,
              ),
            );
          }

          reanchored.push({
            ...row,
            startsAt: nextStart.instant,
            endsAt: nextEnd.instant,
          });
        }

        await replaceTimedExceptionBlocks(reanchored, executor);
      }
    }

    const existingClock: ClockFormat =
      existing?.defaultClockFormat === "12h" ? "12h" : "24h";

    const saved = await upsertSettings(
      {
        businessName: parsed.data.businessName,
        businessTagline:
          parsed.data.businessTagline ?? existing?.businessTagline ?? "",
        contactEmail: parsed.data.contactEmail ?? existing?.contactEmail ?? "",
        contactPhone: parsed.data.contactPhone ?? existing?.contactPhone ?? "",
        studioLocationText:
          parsed.data.studioLocationText ?? existing?.studioLocationText ?? "",
        bookingBannerText:
          parsed.data.bookingBannerText ?? existing?.bookingBannerText ?? "",
        studioClosed:
          parsed.data.studioClosed ?? existing?.studioClosed ?? false,
        studioClosureMessage:
          parsed.data.studioClosureMessage ??
          existing?.studioClosureMessage ??
          "",
        timezone: parsed.data.timezone,
        paymentRegion: targetRegion,
        defaultClockFormat: parsed.data.defaultClockFormat ?? existingClock,
        slotIntervalMinutes: parsed.data.slotIntervalMinutes,
        holdMinutes: parsed.data.holdMinutes,
        minBookingNoticeMinutes:
          parsed.data.minBookingNoticeMinutes ??
          existing?.minBookingNoticeMinutes ??
          DEFAULT_MIN_BOOKING_NOTICE_MINUTES,
        maxBookingHorizonDays:
          parsed.data.maxBookingHorizonDays ??
          existing?.maxBookingHorizonDays ??
          DEFAULT_MAX_BOOKING_HORIZON_DAYS,
        showBookingInsights:
          parsed.data.showBookingInsights ??
          existing?.showBookingInsights ??
          true,
        showVisitorTimezoneToggle:
          parsed.data.showVisitorTimezoneToggle ??
          existing?.showVisitorTimezoneToggle ??
          true,
        emailRemindersEnabled:
          parsed.data.emailRemindersEnabled ??
          existing?.emailRemindersEnabled ??
          true,
        whatsappRemindersEnabled:
          parsed.data.whatsappRemindersEnabled ??
          existing?.whatsappRemindersEnabled ??
          true,
        cancellationPolicyText:
          parsed.data.cancellationPolicyText ??
          existing?.cancellationPolicyText ??
          "",
      },
      executor,
    );
    const today = todayIn(saved.timezone, now);
    const savedClock: ClockFormat =
      saved.defaultClockFormat === "12h" ? "12h" : "24h";

    return success({
      businessName: saved.businessName,
      businessTagline: saved.businessTagline,
      contactEmail: saved.contactEmail,
      contactPhone: saved.contactPhone,
      studioLocationText: saved.studioLocationText,
      bookingBannerText: saved.bookingBannerText,
      studioClosed: saved.studioClosed,
      studioClosureMessage: saved.studioClosureMessage,
      timezone: saved.timezone,
      paymentRegion: saved.paymentRegion,
      defaultClockFormat: savedClock,
      slotIntervalMinutes: saved.slotIntervalMinutes,
      holdMinutes: saved.holdMinutes,
      minBookingNoticeMinutes: saved.minBookingNoticeMinutes,
      maxBookingHorizonDays: saved.maxBookingHorizonDays,
      showBookingInsights: saved.showBookingInsights,
      showVisitorTimezoneToggle: saved.showVisitorTimezoneToggle,
      emailRemindersEnabled: saved.emailRemindersEnabled,
      whatsappRemindersEnabled: saved.whatsappRemindersEnabled,
      cancellationPolicyText: saved.cancellationPolicyText,
      zoneLabel: zoneLabelFor(saved.timezone, today),
      updatedServicesCount,
    });
  });
}

export type MaintenanceSweepExecution = {
  expiredHolds: number;
  remindersSent: number;
  remindersFailed: number;
  refundedCount: number;
  strandedWebhooksFlagged: number;
  stuckPaymentsFlagged: number;
};

export async function triggerOwnerMaintenanceSweeps(
  options: { now?: Date } = {},
): Promise<MaintenanceSweepExecution> {
  const report: ScheduledSweepReport = await runScheduledSweeps({
    now: options.now,
  });

  return {
    expiredHolds: report.holds.expiredCount,
    remindersSent: report.reminders.sent,
    remindersFailed:
      report.reminders.retryableFailed + report.reminders.permanentlyFailed,
    refundedCount: report.webhooksAndRefunds.refunds.refunded,
    strandedWebhooksFlagged: report.webhooksAndRefunds.strandedWebhooksFlagged,
    stuckPaymentsFlagged: report.paymentReconciliation.flaggedCount,
  };
}
