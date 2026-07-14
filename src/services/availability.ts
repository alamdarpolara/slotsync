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
