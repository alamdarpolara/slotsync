// Calendar strings only. A local date is a label rather than an instant, so moving it by a day must
// not depend on a timezone or on a transition, and everything here works in UTC.

const MILLISECONDS_PER_DAY = 86_400_000;
const DATE_LENGTH = 10;
// Noon, so rounding at either end of a day cannot reach the neighbouring date.
const NOON = "T12:00:00Z";

// JavaScript normalises an impossible date instead of refusing it — 2027-02-29 becomes 1 March — so
// a date is checked by formatting it back and comparing, rather than by trusting the parse.
function instantOf(date: string): Date {
  const instant = new Date(`${date}${NOON}`);

  if (
    Number.isNaN(instant.getTime()) ||
    instant.toISOString().slice(0, DATE_LENGTH) !== date
  ) {
    throw new RangeError(`${date} is not a calendar date`);
  }

  return instant;
}

// Sunday is 0, which is what weekly_hours.weekday stores.
export function weekdayOf(date: string): number {
  return instantOf(date).getUTCDay();
}

export function addDays(date: string, days: number): string {
  if (!Number.isInteger(days)) {
    throw new RangeError(`${days} is not a whole number of days`);
  }

  const moved = instantOf(date).getTime() + days * MILLISECONDS_PER_DAY;

  return new Date(moved).toISOString().slice(0, DATE_LENGTH);
}
