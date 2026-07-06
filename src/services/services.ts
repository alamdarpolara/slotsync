import { defaultCurrencyForRegion, type PaymentRegion } from "@/config/booking";
import { getDb } from "@/db";
import {
  countBookingsByServiceIds,
  countBookingsForService,
  createService as insertService,
  deleteServiceById,
  getService,
  listServices,
  setServiceActive,
  updateService as patchService,
  type ServiceRow,
} from "@/db/queries/services";
import { readBusinessSettings } from "@/db/queries/settings";
import { formatPrice, formatStoredPrice } from "@/lib/format";
import { logger } from "@/lib/logger";
import {
  createServiceSchemaForInterval,
  deleteServiceSchema,
  issue,
  parseWith,
  rejected,
  success,
  toggleServiceActiveSchema,
  updateServiceSchemaForInterval,
  type ValidationResult,
} from "@/validation";

import { readBusinessContext } from "./business";
import { fitsSlotGrid } from "./slots";
import { isKnownTimezone } from "./time";

// The actions return stored rows to their caller, and they import from here rather than from db.
export type { ServiceRow } from "@/db/queries/services";

export type OwnerUnformattablePrices = {
  codes: string[];
  serviceCount: number;
  storedPrices: string[];
};

export type OwnerServicesOptions = {
  onUnformattablePrices?: (finding: OwnerUnformattablePrices) => void;
};

export type OwnerServiceRow = ServiceRow & {
  priceFormattable: boolean;
  formattedPrice: string | null;
  storedPriceLabel: string;
  fitsGrid: boolean | null;
  bookingCount: number;
};

export type OwnerCatalogueRead = {
  business: {
    configured: boolean;
    businessName: string | null;
    timezone: string | null;
    slotIntervalMinutes: number | null;
  };
  paymentRegion: PaymentRegion | null;
  defaultCurrency: string;
  services: OwnerServiceRow[];
};

const NOT_FOUND_CODE = "not_found";
const NOT_FOUND_MESSAGE = "No service has that identifier";

