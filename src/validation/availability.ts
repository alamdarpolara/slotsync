import * as z from "zod";

// Opening hours stay wall-clock text here; the service layer converts them to the UTC instants
// that date_exceptions stores, being the only layer that reads business_settings.timezone.

// HH:MM, zero-padded. The stored columns are PostgreSQL time, which accepts this unchanged.
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const timeError = "Must be a 24-hour time, HH:MM";

const timeSchema = z.string().regex(TIME_PATTERN, timeError);

// 0 = Sunday, matching JavaScript getDay() and weekly_hours_weekday_range.
export const weekdaySchema = z.number().int().min(0).max(6, {
  error: "Must be a weekday number, 0 for Sunday through 6 for Saturday",
});

const opensBeforeCloses = "Must close after it opens";

// The rule lives on the exported schema so no caller can validate a day without it.
export const weeklyDaySchema = z
  .object({
    opens: timeSchema,
    closes: timeSchema,
  })
  .refine((day) => day.closes > day.opens, opensBeforeCloses);

export const weeklyHoursEntrySchema = z.object({
  weekday: weekdaySchema,
  // Null means the business is closed on that weekday, so the weekly hours are skipped for it.
  hours: weeklyDaySchema.nullable(),
});

// A whole week replaces the stored one, so it arrives as a single list rather than per-day writes.
export const updateWeeklyHoursSchema = z
  .array(weeklyHoursEntrySchema)
  .max(7)
  .superRefine((entries, context) => {
    const seen = new Set<number>();

    for (const [index, entry] of entries.entries()) {
      if (seen.has(entry.weekday)) {
        context.addIssue({
          code: "custom",
          path: [index, "weekday"],
          message: "Must appear once per week",
        });
      }

      seen.add(entry.weekday);
    }
  });

// Exported because slot calculation asks for the same kind of local calendar date.
export const localDateSchema = z.iso.date({
  error: "Must be a calendar date, YYYY-MM-DD",
});

// A date with no exception rows keeps using the weekly hours; a row means the date is different.
// Both times absent is the explicit closed case, never a magic 00:00-00:00 range.
export const exceptionBlockSchema = z
  .object({
    date: localDateSchema,
    startsAt: timeSchema.optional(),
    endsAt: timeSchema.optional(),
  })
  .superRefine((block, context) => {
    const hasStart = block.startsAt !== undefined;
    const hasEnd = block.endsAt !== undefined;

    if (hasStart !== hasEnd) {
      context.addIssue({
        code: "custom",
        path: [hasStart ? "endsAt" : "startsAt"],
        message: "Must set both times, or neither to close the date",
      });

      return;
    }

    if (
      hasStart &&
      hasEnd &&
      (block.endsAt as string) <= (block.startsAt as string)
    ) {
      context.addIssue({
        code: "custom",
        path: ["endsAt"],
        message: "Must end after it starts",
      });
    }
  });

// Today is a parameter rather than a clock read, so this layer stays pure and the service layer
// supplies the business timezone's idea of today. ISO dates order correctly as plain text.
export function exceptionBlockNotPastSchema(today: string) {
  return exceptionBlockSchema.superRefine((block, context) => {
    if (block.date < today) {
      context.addIssue({
        code: "custom",
        path: ["date"],
        message: "Must be today or later",
      });
    }
  });
}

export const exceptionIdSchema = z.uuid({
  error: "Must be the identifier of an existing exception",
});

export const updateExceptionBlockSchema = z
  .object({
    id: exceptionIdSchema,
    date: localDateSchema,
    startsAt: timeSchema.optional(),
    endsAt: timeSchema.optional(),
  })
  .superRefine((block, context) => {
    const hasStart = block.startsAt !== undefined;
    const hasEnd = block.endsAt !== undefined;

    if (hasStart !== hasEnd) {
      context.addIssue({
        code: "custom",
        path: [hasStart ? "endsAt" : "startsAt"],
        message: "Must set both times, or neither to close the date",
      });

      return;
    }

    if (
      hasStart &&
      hasEnd &&
      (block.endsAt as string) <= (block.startsAt as string)
    ) {
      context.addIssue({
        code: "custom",
        path: ["endsAt"],
        message: "Must end after it starts",
      });
    }
  });

export function updateExceptionBlockNotPastSchema(today: string) {
  return updateExceptionBlockSchema.superRefine((block, context) => {
    if (block.date < today) {
      context.addIssue({
        code: "custom",
        path: ["date"],
        message: "Must be today or later",
      });
    }
  });
}
