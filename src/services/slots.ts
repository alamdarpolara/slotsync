import { getDb, type DbExecutor } from "@/db";
import {
  listExceptionBlocksOn,
  listWeeklyHours,
} from "@/db/queries/availability";
import { expireStaleHolds, listBlockingBookings } from "@/db/queries/bookings";
import { getService } from "@/db/queries/services";
import { weekdayOf } from "@/lib/dates";
import { logger } from "@/lib/logger";
import { rangesOverlap, shiftByMinutes } from "@/lib/ranges";
import {
  issue,
  parseWith,
  rejected,
  slotsQuerySchema,
  success,
  type SlotsQuery,
  type ValidationResult,
} from "@/validation";

import { readBusinessContext, type BusinessContext } from "./business";
import { localToUtc, utcToLocal } from "./time";

const MINUTES_PER_HOUR = 60;
const NOT_FOUND_CODE = "not_found";
const NOT_FOUND_MESSAGE = "No service has that identifier";

export type Slot = {
  startsAt: Date;
  endsAt: Date;
};

// Why a day has nothing to offer. "no_hours" covers a weekday nobody wrote hours for and a window
// too short for this service alike: in neither is there an hour the service could occupy.
export type EmptyDayReason =
  "closed_date" | "no_hours" | "all_past" | "fully_booked";

// A day's answer. empty is null whenever slots remain, and describes the day for a service that is
// offered: a retired service is a service state, which a page settles before it looks at the day.
export type SlotRead = {
  slots: Slot[];
  empty: EmptyDayReason | null;
};

// The known schema limitation, made visible rather than absorbed: bookings_no_overlap excludes over
// instants alone and no column ties a booking to a local day, so a booking from a neighbouring day
// can reach into the day being asked about.
export type SlotInconsistency = {
  kind: "booking_outside_local_day";
  bookingId: string;
  askedFor: string;
  localStartDate: string;
  localEndDate: string;
};

export type SlotQueryOptions = {
  // One clock read for the whole call, pinned by a caller that needs a repeatable answer.
  now?: Date;
  // Loud by default; the suite collects findings instead of reading the console.
  onInconsistency?: (finding: SlotInconsistency) => void;
  // A caller that has already read the business settings hands the context over, so one request
  // reads that row once rather than once per read.
  context?: BusinessContext;
  // A caller that has opened a transaction hands it over, so every statement this read makes runs
  // inside it — and sees what it wrote — rather than on the pool beside it. Handing one over hands
  // the sweep over with it: the caller swept when it opened the transaction, and sweeping again
  // inside it could only expire nothing.
  executor?: DbExecutor;
};

// Bad input is a validation result. A stored row that cannot produce a correct grid is a bug.
export class SlotGridError extends Error {
  readonly reason: "duration_off_grid" | "block_off_date";

  constructor(reason: "duration_off_grid" | "block_off_date", message: string) {
    super(message);
    this.name = "SlotGridError";
    // Extending a built-in breaks instanceof when compiling below ES2022.
    Object.setPrototypeOf(this, SlotGridError.prototype);

    this.reason = reason;
  }
}

// Whether a duration can start on the grid at all: a service that is not a whole number of steps
// long has no slot it could occupy, which is what makes readSlots refuse it. It is exported because
// the question is worth asking before a customer is offered the choice — a picker that lists such a
// service is offering a link whose only outcome is that refusal, and no other date changes it.
// Answering it needs the stored step and nothing else: no hours, no bookings, no grid.
export function fitsSlotGrid(
  durationMinutes: number,
  slotIntervalMinutes: number,
): boolean {
  return durationMinutes % slotIntervalMinutes === 0;
}
