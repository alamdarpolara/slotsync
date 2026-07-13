// Half-open intervals, matching both exclusion constraints in the schema: a range may start exactly
// where another ends without overlapping it.

const MINUTE_MILLISECONDS = 60_000;

export function rangesOverlap(
  startsA: Date,
  endsA: Date,
  startsB: Date,
  endsB: Date,
): boolean {
  return startsA < endsB && startsB < endsA;
}

// Negative minutes move an instant earlier, which is how a cleanup gap widens a booking's start.
export function shiftByMinutes(instant: Date, minutes: number): Date {
  return new Date(instant.getTime() + minutes * MINUTE_MILLISECONDS);
}
