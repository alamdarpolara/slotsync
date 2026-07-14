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

