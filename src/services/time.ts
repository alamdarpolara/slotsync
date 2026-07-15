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

  const offsets = [
    naive - DAY_MILLISECONDS,
    naive,
    naive + DAY_MILLISECONDS,
  ].map((sample) => offsetAt(timezone, new Date(sample)));
  const matches = new Set<number>();

  for (const offset of offsets) {
    const candidate = naive - offset * MINUTE_MILLISECONDS;
    const wall = wallClockAt(timezone, new Date(candidate));

    if (wall.date === date && wall.time === time) {
      matches.add(candidate);
    }
  }

  if (matches.size === 0) {
    return { status: "missing" };
  }

  // The earlier of two is stored, so a block starts when the owner expects instead of an hour late.
  const instant = new Date(Math.min(...matches));

  return matches.size === 1
    ? { status: "unique", instant }
    : { status: "ambiguous", instant };
}

// How a zone reads on one of its own days: the long name with that day's offset, so a label shown
// beside a day stays true when the clocks change. Noon is the hour sampled because no zone's
// transition reaches it, and a day the zone skipped altogether — Apia's 30 December 2011 — is
// answered with the zone's own name rather than with a guess at an hour that never occurred.
export function zoneLabelFor(timezone: string, date: string): string {
  const noon = localToUtc(timezone, date, "12:00");

  return noon.status === "missing"
    ? timezone
    : formatZoneLabel(timezone, noon.instant);
}

// Earliest UTC instant on `date` in `timezone`, stepping past a midnight spring-forward gap when
// 00:00 itself was skipped, or advancing to the next calendar day if an entire date was skipped.
export function startOfLocalDay(timezone: string, date: string): Date {
  for (const time of ["00:00", "00:30", "01:00", "01:30", "02:00"]) {
    const resolved = localToUtc(timezone, date, time);

    if (resolved.status !== "missing") {
      return resolved.instant;
    }
  }

  const nextDate = new Date(
    Date.parse(`${date}T12:00:00.000Z`) + DAY_MILLISECONDS,
  )
    .toISOString()
    .slice(0, 10);
  const next = localToUtc(timezone, nextDate, "00:00");

  if (next.status !== "missing") {
    return next.instant;
  }

  throw new RangeError(`Cannot resolve start of ${date} in ${timezone}`);
}
