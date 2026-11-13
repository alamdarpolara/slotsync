"use client";

import { Command, Radio } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";

const emptySubscribe = () => () => {};

function useIsHydrated(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
}

function formatLiveZoneClock(timezone: string, instant: Date): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(instant);
  } catch {
    return instant.toISOString().slice(11, 19);
  }
}

export function SidebarStudioPulse({
  timezoneLabel,
}: {
  timezoneLabel?: string | null;
}) {
  const hydrated = useIsHydrated();
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    if (!hydrated) {
      return;
    }
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hydrated]);

  const zone = timezoneLabel?.split(" · ")[0]?.trim() || "UTC";

  return (
    <div className="space-y-2.5 rounded-xl border border-sidebar-border bg-card p-3 text-xs shadow-2xs">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          <Radio className="size-3.5 text-primary" aria-hidden="true" />
          Studio clock
        </span>
        <span className="rounded-full border border-primary/35 bg-primary/14 px-2 py-0.5 font-mono text-[10px] font-semibold text-foreground">
          Live
        </span>
      </div>

      <div className="flex items-baseline justify-between gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5">
        <span className="truncate text-[11px] text-muted-foreground">
          {zone}
        </span>
        <span className="font-mono text-xs font-semibold text-foreground">
          {hydrated ? formatLiveZoneClock(zone, now) : "--:--:--"}
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <Command className="size-3" aria-hidden="true" />K palette
        </span>
        <span className="font-mono text-[10px]">G+B · G+A · G+S · G+,</span>
      </div>
    </div>
  );
}
