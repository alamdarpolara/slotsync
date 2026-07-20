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

// Minutes from local midnight, which is what the grid is counted in.
type Window = {
  opensAt: number;
  closesAt: number;
};

// A date an exception closed outright is told apart from one nobody wrote hours for, because a page
// says something different about each.
type DayWindows = { closed: true } | { closed: false; windows: Window[] };

// PostgreSQL reports a time column as HH:MM:SS, so the seconds are dropped rather than parsed.
function minutesOf(time: string): number {
  const [hour = "0", minute = "0"] = time.split(":");

  return Number(hour) * MINUTES_PER_HOUR + Number(minute);
}

function timeOf(minutes: number): string {
  const hour = Math.floor(minutes / MINUTES_PER_HOUR);
  const minute = minutes % MINUTES_PER_HOUR;

  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function warnInconsistency(finding: SlotInconsistency): void {
  logger.warn("slots.booking_window_inconsistency", {
    bookingId: finding.bookingId,
    localStartDate: finding.localStartDate,
    localEndDate: finding.localEndDate,
    askedFor: finding.askedFor,
    message: `Booking ${finding.bookingId} spans ${finding.localStartDate} to ${finding.localEndDate} locally but blocks slots on ${finding.askedFor}`,
  });
}

// Exception blocks replace the weekly hours for their date entirely, and a null pair closes it.
// Both are stored as UTC instants, so the window they describe is read back through the one
// conversion helper rather than a second path.
async function windowsFor(
  timezone: string,
  date: string,
  executor?: DbExecutor,
): Promise<DayWindows> {
  const exceptions = await listExceptionBlocksOn(date, executor);

  if (exceptions.some((row) => row.startsAt === null)) {
    return { closed: true };
  }

  if (exceptions.length > 0) {
    const windows = exceptions.flatMap((row) => {
      if (row.startsAt === null || row.endsAt === null) {
        return [];
      }

      const opens = utcToLocal(timezone, row.startsAt);
      const closes = utcToLocal(timezone, row.endsAt);

      // Nothing in the schema ties these instants to the date column beside them.
      if (opens.date !== date || closes.date !== date) {
        throw new SlotGridError(
          "block_off_date",
          `An exception block stored for ${date} holds instants falling on ${opens.date} and ${closes.date} where the business is`,
        );
      }

      return [
        { opensAt: minutesOf(opens.time), closesAt: minutesOf(closes.time) },
      ];
    });

    return { closed: false, windows };
  }

  const weekday = weekdayOf(date);
  const weekly = await listWeeklyHours(executor);

  // The schema allows several rows per weekday even though the owner actions write at most one, so
  // each row is its own window rather than an error.
  return {
    closed: false,
    windows: weekly
      .filter((row) => row.weekday === weekday)
      .map((row) => ({
        opensAt: minutesOf(row.opens),
        closesAt: minutesOf(row.closes),
      })),
  };
}

// The one answer this feature gives: every slot a customer could book right now for this service on
// this date, as UTC instants, sorted and deduplicated, and why there are none when there are none.
//
// The read owns a transaction when its caller does not, and the first statement in that transaction
// expires every hold whose time has passed — so the day answered is the day that is true at the
// moment asked, not the one the last sweep happened to leave behind, and a lapsed hold stops blocking
// with no scheduler running anywhere. That is the only write this read makes and it is idempotent:
// with nothing lapsed it changes no row. A caller that hands over its own transaction has swept
// already, at the top of it, and is trusted to have done so.
export async function readSlots(
  input: unknown,
  options: SlotQueryOptions = {},
): Promise<ValidationResult<SlotRead>> {
  const parsed = parseWith(slotsQuerySchema, input);

  if (!parsed.ok) {
    return parsed;
  }

  // Resolved here rather than below, so the sweep and the grid answer from one reading of the clock.
  const pinned = { ...options, now: options.now ?? new Date() };

  if (options.executor !== undefined) {
    return slotsFor(parsed.data, pinned, options.executor);
  }

  return getDb().transaction(async (executor) => {
    await expireStaleHolds(pinned.now, executor);

    return slotsFor(parsed.data, pinned, executor);
  });
}

// The grid itself, on an executor already chosen: one settings row, one service row, one window read
// and one range scan for the bookings that block, in that order.
async function slotsFor(
  query: SlotsQuery,
  options: SlotQueryOptions & { now: Date },
  executor: DbExecutor,
): Promise<ValidationResult<SlotRead>> {
  // Within one request the settings row a caller read is the row this would fetch.
  const context = options.context ?? (await readBusinessContext(executor));

  if (!context.ok) {
    return rejected(...context.issues);
  }

  const {
    timezone,
    slotIntervalMinutes,
    minBookingNoticeMinutes,
    studioClosed,
  } = context.settings;
  const { serviceId, date } = query;
  const service = await getService(serviceId, executor);

  if (!service) {
    return rejected(issue("serviceId", NOT_FOUND_CODE, NOT_FOUND_MESSAGE));
  }

  // Not bookable is an empty answer, not a failure, so a public page can hide the service quietly.
  if (!service.active) {
    return success({ slots: [], empty: null });
  }

  // The actions refuse a duration that does not fit the grid, so a row that breaks it is a bug and
  // guessing a grid for it would offer slots no booking could occupy.
  if (!fitsSlotGrid(service.durationMinutes, slotIntervalMinutes)) {
    throw new SlotGridError(
      "duration_off_grid",
      `Service ${service.id} lasts ${service.durationMinutes} minutes, which is not a whole number of ${slotIntervalMinutes}-minute slots`,
    );
  }

  // Temporary global studio closure pauses all public slot offerings and holds cleanly.
  if (studioClosed) {
    return success({ slots: [], empty: "closed_date" });
  }

  const duration = service.durationMinutes;
  const day = await windowsFor(timezone, date, executor);

  // A date an exception closed outranks everything else about it, the clock included.
  if (day.closed) {
    return success({ slots: [], empty: "closed_date" });
  }

  const candidates: Slot[] = [];

  for (const window of day.windows) {
    // The grid is anchored to local midnight and clipped to the window, so a window that opens
    // between two grid points loses the part of the interval before it.
    const first =
      Math.ceil(window.opensAt / slotIntervalMinutes) * slotIntervalMinutes;

    for (
      let start = first;
      start + duration <= window.closesAt;
      start += slotIntervalMinutes
    ) {
      const begins = localToUtc(timezone, date, timeOf(start));

      // Across a transition a wall clock that does not occur is skipped, and one that occurs twice
      // is taken at its first occurrence, which is the instant localToUtc already returns.
      if (begins.status === "missing") {
        continue;
      }

      // The end is elapsed time rather than a second wall clock, so a slot keeps its length when the
      // clocks move and consecutive starts stay one interval apart in UTC across the transition.
      candidates.push({
        startsAt: begins.instant,
        endsAt: shiftByMinutes(begins.instant, duration),
      });
    }
  }

  // Nobody wrote hours for the weekday, or the hours are shorter than the service: either way the
  // day holds no hour this service could occupy, and the clock has nothing to say about it yet.
  if (candidates.length === 0) {
    return success({ slots: [], empty: "no_hours" });
  }

  const { now } = options;
  const earliestBookableInstant =
    minBookingNoticeMinutes > 0
      ? shiftByMinutes(now, minBookingNoticeMinutes)
      : now;
  const offered = candidates
    .filter((slot) => slot.startsAt >= earliestBookableInstant)
    .sort((left, right) => left.startsAt.getTime() - right.startsAt.getTime());
  const earliest = offered.at(0);
  const latest = offered.at(-1);

  // Every candidate starts before now, so the day has gone and no booking can bring it back.
  if (earliest === undefined || latest === undefined) {
    return success({ slots: [], empty: "all_past" });
  }

  const report = options.onInconsistency ?? warnInconsistency;
  // One range scan for the day, widened inside the query by the widest cleanup gap in the catalogue.
  const blocking = await listBlockingBookings(
    earliest.startsAt,
    latest.endsAt,
    executor,
  );
  const occupied = blocking.map((booking) => {
    const startsOn = utcToLocal(timezone, booking.startsAt).date;
    const endsOn = utcToLocal(timezone, booking.endsAt).date;

    if (startsOn !== date || endsOn !== date) {
      report({
        kind: "booking_outside_local_day",
        bookingId: booking.id,
        askedFor: date,
        localStartDate: startsOn,
        localEndDate: endsOn,
      });
    }

    // The booked service's own gap, on both sides, so the cleanup time is respected before and after.
    return {
      startsAt: shiftByMinutes(booking.startsAt, -booking.bufferMinutes),
      endsAt: shiftByMinutes(booking.endsAt, booking.bufferMinutes),
    };
  });

  const free = offered.filter(
    (slot) =>
      !occupied.some((booking) =>
        rangesOverlap(
          slot.startsAt,
          slot.endsAt,
          booking.startsAt,
          booking.endsAt,
        ),
      ),
  );

  // Keyed by the instant a slot starts, so two windows sharing a grid point yield one slot.
  const unique = new Map<number, Slot>();

  for (const slot of free) {
    unique.set(slot.startsAt.getTime(), slot);
  }

  // There was something on offer, and every one of them is taken.
  if (unique.size === 0) {
    return success({ slots: [], empty: "fully_booked" });
  }

  return success({ slots: [...unique.values()], empty: null });
}

// The slots alone, which is the whole of the answer this read gave before it could say why a day
// was empty. Both names do the same work once, so they cannot disagree.
export async function availableSlots(
  input: unknown,
  options: SlotQueryOptions = {},
): Promise<ValidationResult<Slot[]>> {
  const read = await readSlots(input, options);

  return read.ok ? success(read.data.slots) : read;
}
