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
