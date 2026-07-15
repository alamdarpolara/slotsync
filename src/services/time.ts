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
