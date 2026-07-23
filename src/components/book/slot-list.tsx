import { randomUUID } from "node:crypto";

import type { Slot } from "@/services/slots";
import { utcToLocal } from "@/services/time";

import {
  SlotListItem,
  SlotSubmitButton,
  SlotViewProvider,
  type DayPeriod,
} from "./slot-picker-client";

function periodForWallClock(wallClock24: string): Exclude<DayPeriod, "all"> {
  const hour = Number(wallClock24.split(":")[0]);
  if (hour < 12) return "morning";
  if (hour < 17) return "afternoon";
  return "evening";
}

export function SlotList({
  slots,
  timezone,
  serviceId,
  date,
  action,
}: {
  slots: readonly Slot[];
  timezone: string;
  serviceId: string;
  date: string;
  holdMinutes?: number;
  action: (input: FormData) => Promise<void>;
}) {
  const decorated = slots.map((slot) => {
    const starts = utcToLocal(timezone, slot.startsAt);
    const ends = utcToLocal(timezone, slot.endsAt);
    const period = periodForWallClock(starts.time);

    return {
      slot,
      startsIso: slot.startsAt.toISOString(),
      endsIso: slot.endsAt.toISOString(),
      starts24: starts.time,
      ends24: ends.time,
      period,
    };
  });

  const periodOrder: readonly Exclude<DayPeriod, "all">[] = [
    "morning",
    "afternoon",
    "evening",
  ];
  const availablePeriods = periodOrder.filter((p) =>
    decorated.some((item) => item.period === p),
  );

  return (
    <section
      aria-labelledby="available-times"
      className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-xs sm:p-5"
    >
      <h2
        id="available-times"
        className="text-xs font-medium tracking-widest text-muted-foreground uppercase"
      >
        Available times
      </h2>

      <SlotViewProvider
        availablePeriods={availablePeriods}
        totalSlots={decorated.length}
      >
        <ul className="grid max-h-[28rem] grid-cols-1 gap-2 overflow-y-auto pr-1 2xl:grid-cols-2">
          {decorated.map((item) => (
            <SlotListItem key={item.startsIso} slotPeriod={item.period}>
              <form action={action}>
                <input type="hidden" name="serviceId" value={serviceId} />
                <input type="hidden" name="date" value={date} />
                <input type="hidden" name="startsAt" value={item.startsIso} />
                <input type="hidden" name="holdToken" value={randomUUID()} />

                <SlotSubmitButton
                  startsIso={item.startsIso}
                  endsIso={item.endsIso}
                  starts24={item.starts24}
                  ends24={item.ends24}
                />
              </form>
            </SlotListItem>
          ))}
        </ul>
      </SlotViewProvider>
    </section>
  );
}
