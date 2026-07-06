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
