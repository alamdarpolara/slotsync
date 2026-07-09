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
