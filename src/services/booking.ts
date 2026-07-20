import { formatStoredPrice, isKnownCurrency } from "@/lib/format";
import type { BookNotice } from "@/lib/links";
import { logger } from "@/lib/logger";
import type { BookQueryRead } from "@/validation";

import { listBookableServices, type ServiceRow } from "./services";
import { readBusinessContext, type BusinessContext } from "./business";
import {
  fitsSlotGrid,
  readSlots,
  SlotGridError,
  type EmptyDayReason,
  type Slot,
} from "./slots";
import { todayIn, zoneLabelFor } from "./time";

