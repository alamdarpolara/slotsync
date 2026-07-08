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

export async function toggleServiceActive(
  input: unknown,
): Promise<ValidationResult<ServiceRow>> {
  const parsed = parseWith(toggleServiceActiveSchema, input);

  if (!parsed.ok) {
    return parsed;
  }

  const toggled = await setServiceActive(parsed.data.id, parsed.data.active);

  if (!toggled) {
    return rejected(issue("id", NOT_FOUND_CODE, NOT_FOUND_MESSAGE));
  }

  return success(toggled);
}

export type DeletedService = {
  deletedId: string;
};

export async function deleteService(
  input: unknown,
): Promise<ValidationResult<DeletedService>> {
  const parsed = parseWith(deleteServiceSchema, input);

  if (!parsed.ok) {
    return parsed;
  }

  const { id } = parsed.data;

  return getDb().transaction(async (executor) => {
    const existing = await getService(id, executor);

    if (existing === undefined) {
      return rejected(issue("id", NOT_FOUND_CODE, NOT_FOUND_MESSAGE));
    }

    const totalBookings = await countBookingsForService(id, executor);

    if (totalBookings > 0) {
      return rejected(
        issue(
          "id",
          "service_has_bookings",
          "Cannot delete a service with booking history; retire it instead so historical records stay intact",
        ),
      );
    }

    try {
      const removed = await deleteServiceById(id, executor);

      if (!removed) {
        return rejected(issue("id", NOT_FOUND_CODE, NOT_FOUND_MESSAGE));
      }

      return success({ deletedId: id });
    } catch (error) {
      const cause =
        error !== null && typeof error === "object" && "cause" in error
          ? (error as { cause?: unknown }).cause
          : error;
      const code =
        cause !== null && typeof cause === "object" && "code" in cause
          ? (cause as { code?: unknown }).code
          : undefined;

      if (code === "23503") {
        return rejected(
          issue(
            "id",
            "service_has_bookings",
            "Cannot delete a service with booking history; retire it instead so historical records stay intact",
          ),
        );
      }

      throw error;
    }
  });
}

function warnUnformattablePrices(finding: OwnerUnformattablePrices): void {
  const services =
    finding.serviceCount === 1
      ? "1 service"
      : `${finding.serviceCount} services`;

  logger.warn("catalogue.unformattable_prices", {
    serviceCount: finding.serviceCount,
    codes: finding.codes,
    message: `Owner catalogue cannot format a price for ${services}: no exponent is known for ${finding.codes.join(", ")}. Stored as ${finding.storedPrices.join(", ")}.`,
  });
}

function projectOwnerServices(
  rows: ServiceRow[],
  slotIntervalMinutes: number | null,
  bookingCounts: ReadonlyMap<string, number>,
  options: OwnerServicesOptions,
): OwnerServiceRow[] {
  const projected = rows.map((row) => {
    const formattedPrice = formatPrice(row.price, row.currency);

    return {
      ...row,
      priceFormattable: formattedPrice !== null,
      formattedPrice,
      storedPriceLabel: formatStoredPrice(row.price, row.currency),
      fitsGrid:
        slotIntervalMinutes === null
          ? null
          : fitsSlotGrid(row.durationMinutes, slotIntervalMinutes),
      bookingCount: bookingCounts.get(row.id) ?? 0,
    };
  });

  const unformattable = projected.filter(
    (service) => !service.priceFormattable,
  );

  if (unformattable.length > 0) {
    (options.onUnformattablePrices ?? warnUnformattablePrices)({
      codes: [...new Set(unformattable.map((service) => service.currency))],
      serviceCount: unformattable.length,
      storedPrices: unformattable.map((service) => service.storedPriceLabel),
    });
  }

  return projected;
}

export async function readOwnerCatalogue(
  options: OwnerServicesOptions = {},
): Promise<OwnerCatalogueRead> {
  const [rows, settings] = await Promise.all([
    listServices({ activeOnly: false }),
    readBusinessSettings(),
  ]);
  const bookingCounts = await countBookingsByServiceIds(
    rows.map((row) => row.id),
  );
  const slotIntervalMinutes = settings ? settings.slotIntervalMinutes : null;
  const paymentRegion = settings?.paymentRegion ?? null;

  return {
    business: {
      configured: settings !== undefined && isKnownTimezone(settings.timezone),
      businessName: settings?.businessName ?? null,
      timezone: settings?.timezone ?? null,
      slotIntervalMinutes,
    },
    paymentRegion,
    defaultCurrency: defaultCurrencyForRegion(paymentRegion ?? "worldwide"),
    services: projectOwnerServices(
      rows,
      slotIntervalMinutes,
      bookingCounts,
      options,
    ),
  };
}

// The owner manages the whole catalogue, so this lists the services hidden from the public page too.
// A server component reads it behind its own requireOwner(); it is deliberately not an action, so
// there is one authorization path for the read rather than two.
export async function listServicesForOwner(
  options: OwnerServicesOptions = {},
): Promise<OwnerServiceRow[]> {
  return (await readOwnerCatalogue(options)).services;
}

// The public page offers what a customer can book, so a retired service is not in this list and no
// template can render one by accident. The query already filters; this is the name for that half.
export async function listBookableServices(): Promise<ServiceRow[]> {
  return listServices({ activeOnly: true });
}
