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

export async function createService(
  input: unknown,
): Promise<ValidationResult<ServiceRow>> {
  const context = await readBusinessContext();

  if (!context.ok) {
    return rejected(...context.issues);
  }

  // The duration has to fit the booking grid, and only the settings row knows how wide it is.
  const parsed = parseWith(
    createServiceSchemaForInterval(context.settings.slotIntervalMinutes),
    input,
  );

  if (!parsed.ok) {
    return parsed;
  }

  // Duration, buffer and price were checked here, so the column checks are a backstop and not the
  // reason a caller is told no.
  return success(
    await insertService({
      ...parsed.data,
      currency:
        parsed.data.currency ??
        defaultCurrencyForRegion(context.settings.paymentRegion),
    }),
  );
}

export async function updateService(
  input: unknown,
): Promise<ValidationResult<ServiceRow>> {
  const context = await readBusinessContext();

  if (!context.ok) {
    return rejected(...context.issues);
  }

  const parsed = parseWith(
    updateServiceSchemaForInterval(context.settings.slotIntervalMinutes),
    input,
  );

  if (!parsed.ok) {
    return parsed;
  }

  const { id, ...patch } = parsed.data;

  // The schema already required an identifier; this narrows it for the compiler.
  if (id === undefined) {
    return rejected(
      issue("id", "missing_id", "Must say which service to update"),
    );
  }

  const updated = await patchService(id, patch);

  if (!updated) {
    return rejected(issue("id", NOT_FOUND_CODE, NOT_FOUND_MESSAGE));
  }

  return success(updated);
}
