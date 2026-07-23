import { randomUUID } from "node:crypto";

import type { Slot } from "@/services/slots";
import { utcToLocal } from "@/services/time";

import {
  SlotListItem,
  SlotSubmitButton,
  SlotViewProvider,
  type DayPeriod,
} from "./slot-picker-client";

function periodForWallClock(wallClock24: string): Exclude<DayPeriod, "all"> {
  const hour = Number(wallClock24.split(":")[0]);
  if (hour < 12) return "morning";
  if (hour < 17) return "afternoon";
  return "evening";
}
