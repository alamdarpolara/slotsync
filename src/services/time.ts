// The timezone boundary. Wall-clock values the owner types become UTC instants here and nowhere
// else, and stored instants become wall clock here on the way back out for display.

import { formatZoneLabel, isKnownTimezone } from "@/lib/format";

export { isKnownTimezone };

export type WallClock = {
  date: string;
  time: string;
};

// A wall clock that occurs once, twice when the clocks fall back, or never when they spring forward.
export type ZonedInstant =
  | { status: "unique"; instant: Date }
  | { status: "ambiguous"; instant: Date }
  | { status: "missing" };

const DAY_MILLISECONDS = 86_400_000;
const MINUTE_MILLISECONDS = 60_000;

// Parts rather than a formatted string: a locale's punctuation and field order are not this
// module's business, and hourCycle h23 keeps midnight at 00 instead of 24.
function wallClockAt(timezone: string, instant: Date): WallClock {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);

  const value = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";

  return {
    date: `${value("year")}-${value("month")}-${value("day")}`,
    time: `${value("hour")}:${value("minute")}`,
  };
}

//Minutes east of UTC, so 09:00 in Asia/Kolkata is +330 and 09:00 in New York is -300 or -240.
function offsetAt(timezone: string, instant: Date): number {
  const wall = wallClockAt(timezone, instant);

  return (
    (Date.parse(`${wall.date}T${wall.time}:00.000Z`) - instant.getTime()) /
    MINUTE_MILLISECONDS
  );
}

export function utcToLocal(timezone: string, instant: Date): WallClock {
  return wallClockAt(timezone, instant);
}

// Today where the business is. A caller that has already read the clock passes that instant in, so
// one request answers from one moment rather than two reads that could straddle local midnight.
export function todayIn(timezone: string, now: Date = new Date()): string {
  return wallClockAt(timezone, now).date;
}

// Built on Intl alone: offsets are sampled a day either side of the wall clock, and a candidate
// counts only if converting it back yields the very wall clock the owner entered.
export function localToUtc(
  timezone: string,
  date: string,
  time: string,
): ZonedInstant {
  const naive = Date.parse(`${date}T${time}:00.000Z`);

  if (Number.isNaN(naive)) {
    return { status: "missing" };
  }

