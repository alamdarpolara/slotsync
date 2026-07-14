import { getDb } from "@/db";
import { DbConflictError } from "@/db/errors";
import {
  deleteExceptionBlock,
  getExceptionBlockById,
  insertExceptionBlock,
  listExceptionBlocksFrom,
  listExceptionBlocksOn,
  listWeeklyHours,
  replaceWeeklyHours,
  updateExceptionBlockById,
  type DateExceptionRow,
  type ExceptionBlockInput,
  type WeeklyHoursDay,
  type WeeklyHoursRow,
} from "@/db/queries/availability";
import { rangesOverlap } from "@/lib/ranges";
import {
  exceptionBlockNotPastSchema,
  exceptionIdSchema,
  issue,
  parseWith,
  rejected,
  success,
  updateExceptionBlockNotPastSchema,
  updateWeeklyHoursSchema,
  type ValidationIssue,
  type ValidationResult,
} from "@/validation";

import { readBusinessContext } from "./business";
import { localToUtc, todayIn, utcToLocal, zoneLabelFor } from "./time";

// The actions return stored rows to their caller, and they import from here rather than from db.
export type {
  DateExceptionRow,
  WeeklyHoursRow,
} from "@/db/queries/availability";

const OVERLAP_CODE = "overlapping_block";
const OVERLAP_MESSAGE = "This overlaps a block already on that date";
const CLOSED_CODE = "already_closed";
const CLOSED_MESSAGE = "This date is already closed";
const MISSING_TIME_CODE = "local_time_missing";
const MISSING_TIME_MESSAGE =
  "That time does not occur on this date where the business is";

export type AddedExceptionBlock = {
  block: DateExceptionRow;
  // True when the wall clock occurred twice that day and the earlier instant was stored.
  ambiguousLocalTime: boolean;
};

export type RemovedExceptionBlock = {
  removedId: string;
};

function conflictIssues(error: DbConflictError): ValidationIssue[] {
  return error.constraint === "date_exceptions_no_overlap"
    ? [issue("startsAt", OVERLAP_CODE, OVERLAP_MESSAGE)]
    : [issue("date", CLOSED_CODE, CLOSED_MESSAGE)];
}

// Another save can reach the constraint between the read and the write, and that is still a field
// error rather than a failed request.
async function writeBlock(
  input: ExceptionBlockInput,
  ambiguousLocalTime: boolean,
): Promise<ValidationResult<AddedExceptionBlock>> {
  try {
    const block = await insertExceptionBlock(input);

    return success({ block, ambiguousLocalTime });
  } catch (error) {
    if (error instanceof DbConflictError) {
      return rejected(...conflictIssues(error));
    }

    throw error;
  }
}

export async function updateWeeklyHours(
  input: unknown,
): Promise<ValidationResult<WeeklyHoursRow[]>> {
  const parsed = parseWith(updateWeeklyHoursSchema, input);

  if (!parsed.ok) {
    return parsed;
  }

  // Weekly hours are wall clock in the business timezone and stay that way: the same 09:00 opens
  // the shop every week, whatever UTC instant that falls on. A null day is closed and stores no row.
  const openDays: WeeklyHoursDay[] = parsed.data.flatMap((entry) =>
    entry.hours === null
      ? []
      : [
          {
            weekday: entry.weekday,
            opens: entry.hours.opens,
            closes: entry.hours.closes,
          },
        ],
  );

  await replaceWeeklyHours(openDays);

  return success(await listWeeklyHours());
}

export async function addExceptionBlock(
  input: unknown,
): Promise<ValidationResult<AddedExceptionBlock>> {
  const context = await readBusinessContext();

  if (!context.ok) {
    return rejected(...context.issues);
  }

  const timezone = context.settings.timezone;
  const parsed = parseWith(
    exceptionBlockNotPastSchema(todayIn(timezone)),
    input,
  );

  if (!parsed.ok) {
    return parsed;
  }

  const { date, startsAt, endsAt } = parsed.data;
  const existing = await listExceptionBlocksOn(date);
  const closedAlready = existing.some((row) => row.startsAt === null);

  // Closed wins in both directions, so a date is either closed or it has hours and never both.
  if (startsAt === undefined || endsAt === undefined) {
    if (closedAlready) {
      return rejected(issue("date", CLOSED_CODE, CLOSED_MESSAGE));
    }

    if (existing.length > 0) {
      return rejected(
        issue(
          "date",
          "date_has_hours",
          "This date already has opening hours; remove them before closing it",
        ),
      );
    }

    return writeBlock({ date, startsAt: null, endsAt: null }, false);
  }

  if (closedAlready) {
    return rejected(
      issue(
        "date",
        CLOSED_CODE,
        "This date is already closed; remove the closure before adding hours",
      ),
    );
  }

  const start = localToUtc(timezone, date, startsAt);
  const end = localToUtc(timezone, date, endsAt);

  if (start.status === "missing") {
    return rejected(issue("startsAt", MISSING_TIME_CODE, MISSING_TIME_MESSAGE));
  }

  if (end.status === "missing") {
    return rejected(issue("endsAt", MISSING_TIME_CODE, MISSING_TIME_MESSAGE));
  }

  // The wall clock was ordered before the conversion; a transition is not allowed to undo that.
  if (end.instant <= start.instant) {
    return rejected(
      issue("endsAt", "ends_before_start", "Must end after it starts"),
    );
  }

  const clash = existing.find(
    (row) =>
      row.startsAt !== null &&
      row.endsAt !== null &&
      rangesOverlap(start.instant, end.instant, row.startsAt, row.endsAt),
  );

  if (clash) {
    return rejected(issue("startsAt", OVERLAP_CODE, OVERLAP_MESSAGE));
  }

  return writeBlock(
    { date, startsAt: start.instant, endsAt: end.instant },
    start.status === "ambiguous" || end.status === "ambiguous",
  );
}

export async function removeExceptionBlock(
  input: unknown,
): Promise<ValidationResult<RemovedExceptionBlock>> {
  const parsed = parseWith(exceptionIdSchema, input);

  if (!parsed.ok) {
    return parsed;
  }

  // A block in the past may still be removed, so nothing here compares the date with today.
  const removed = await deleteExceptionBlock(parsed.data);

  if (!removed) {
    return rejected(
      issue("", "not_found", "No exception block has that identifier"),
    );
  }

  return success({ removedId: parsed.data });
}

export type UpdatedExceptionBlock = AddedExceptionBlock;

export async function updateExceptionBlock(
  input: unknown,
): Promise<ValidationResult<AddedExceptionBlock>> {
  const context = await readBusinessContext();

  if (!context.ok) {
    return rejected(...context.issues);
  }

  const timezone = context.settings.timezone;
  const parsed = parseWith(
    updateExceptionBlockNotPastSchema(todayIn(timezone)),
    input,
  );

  if (!parsed.ok) {
    return parsed;
  }

  const { id, date, startsAt, endsAt } = parsed.data;

  return getDb().transaction(async (executor) => {
    const current = await getExceptionBlockById(id, executor);

    if (current === undefined) {
      return rejected(
        issue("", "not_found", "No exception block has that identifier"),
      );
    }

    const others = (await listExceptionBlocksOn(date, executor)).filter(
      (row) => row.id !== id,
    );
    const closedAlready = others.some((row) => row.startsAt === null);

    let nextInput: ExceptionBlockInput;
    let ambiguousLocalTime = false;

    if (startsAt === undefined || endsAt === undefined) {
      if (closedAlready) {
        return rejected(issue("date", CLOSED_CODE, CLOSED_MESSAGE));
      }

      if (others.length > 0) {
        return rejected(
          issue(
            "date",
            "date_has_hours",
            "This date already has opening hours; remove them before closing it",
          ),
        );
      }

      nextInput = { date, startsAt: null, endsAt: null };
    } else {
      if (closedAlready) {
        return rejected(
          issue(
            "date",
            CLOSED_CODE,
            "This date is already closed; remove the closure before adding hours",
          ),
        );
      }

      const start = localToUtc(timezone, date, startsAt);
      const end = localToUtc(timezone, date, endsAt);

      if (start.status === "missing") {
        return rejected(
          issue("startsAt", MISSING_TIME_CODE, MISSING_TIME_MESSAGE),
        );
      }

      if (end.status === "missing") {
        return rejected(
          issue("endsAt", MISSING_TIME_CODE, MISSING_TIME_MESSAGE),
        );
      }

      if (end.instant <= start.instant) {
        return rejected(
          issue("endsAt", "ends_before_start", "Must end after it starts"),
        );
      }

      const clash = others.find(
        (row) =>
          row.startsAt !== null &&
          row.endsAt !== null &&
          rangesOverlap(start.instant, end.instant, row.startsAt, row.endsAt),
      );

      if (clash) {
        return rejected(issue("startsAt", OVERLAP_CODE, OVERLAP_MESSAGE));
      }

      nextInput = { date, startsAt: start.instant, endsAt: end.instant };
      ambiguousLocalTime =
        start.status === "ambiguous" || end.status === "ambiguous";
    }

    try {
      const updated = await updateExceptionBlockById(id, nextInput, executor);

      if (updated === undefined) {
        return rejected(
          issue("", "not_found", "No exception block has that identifier"),
        );
      }

      return success({ block: updated, ambiguousLocalTime });
    } catch (error) {
      if (error instanceof DbConflictError) {
        return rejected(...conflictIssues(error));
      }

      throw error;
    }
  });
}

const WEEKDAY_NAMES: ReadonlyArray<string> = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

export type OwnerWeekdaySchedule = {
  weekday: number;
  dayName: string;
  isOpen: boolean;
  opens: string;
  closes: string;
};

export type OwnerExceptionItem = {
  id: string;
  date: string;
  isClosed: boolean;
  localStartsAt: string | null;
  localEndsAt: string | null;
  zoneLabel: string;
};

export type OwnerAvailabilityRead =
  | { state: "not_configured"; issues: ValidationIssue[] }
  | {
      state: "ready";
      business: {
        name: string;
        timezone: string;
        slotIntervalMinutes: number;
        today: string;
        zoneLabel: string;
      };
      week: OwnerWeekdaySchedule[];
      exceptions: OwnerExceptionItem[];
    };

export async function readOwnerAvailability(
  options: { now?: Date } = {},
): Promise<OwnerAvailabilityRead> {
  const context = await readBusinessContext();

  if (!context.ok) {
    return { state: "not_configured", issues: context.issues };
  }

  const now = options.now ?? new Date();
  const { businessName, timezone, slotIntervalMinutes } = context.settings;
  const today = todayIn(timezone, now);

  const [storedWeek, storedExceptions] = await Promise.all([
    listWeeklyHours(),
    listExceptionBlocksFrom(today),
  ]);

  const byWeekday = new Map<number, WeeklyHoursRow>();
  for (const row of storedWeek) {
    byWeekday.set(row.weekday, row);
  }

  const week: OwnerWeekdaySchedule[] = WEEKDAY_NAMES.map((dayName, weekday) => {
    const row = byWeekday.get(weekday);

    if (row === undefined) {
      return {
        weekday,
        dayName,
        isOpen: false,
        opens: "09:00",
        closes: "17:00",
      };
    }

    return {
      weekday,
      dayName,
      isOpen: true,
      opens: row.opens.slice(0, 5),
      closes: row.closes.slice(0, 5),
    };
  });

  const exceptions: OwnerExceptionItem[] = storedExceptions.map((row) => {
    const isClosed = row.startsAt === null || row.endsAt === null;

    return {
      id: row.id,
      date: row.date,
      isClosed,
      localStartsAt:
        row.startsAt === null ? null : utcToLocal(timezone, row.startsAt).time,
      localEndsAt:
        row.endsAt === null ? null : utcToLocal(timezone, row.endsAt).time,
      zoneLabel: zoneLabelFor(timezone, row.date),
    };
  });

  return {
    state: "ready",
    business: {
      name: businessName,
      timezone,
      slotIntervalMinutes,
      today,
      zoneLabel: zoneLabelFor(timezone, today),
    },
    week,
    exceptions,
  };
}
