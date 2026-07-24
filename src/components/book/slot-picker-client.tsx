"use client";

import { Clock, Globe2, Loader2, Sparkles } from "lucide-react";
import {
  createContext,
  useContext,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useFormStatus } from "react-dom";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ClockFormat } from "@/config/booking";
import { bookHref } from "@/lib/links";
import { cn } from "@/lib/utils";

export type DayPeriod = "all" | "morning" | "afternoon" | "evening";

type BookingWorkspaceContextValue = {
  isNavigating: boolean;
  use12Hour: boolean;
  setUse12Hour: (value: boolean) => void;
  showVisitorZone: boolean;
  setShowVisitorZone: (value: boolean) => void;
  visitorTimezone: string | null;
  studioTimezone: string;
};

const BookingWorkspaceContext = createContext<BookingWorkspaceContextValue>({
  isNavigating: false,
  use12Hour: false,
  setUse12Hour: () => {},
  showVisitorZone: false,
  setShowVisitorZone: () => {},
  visitorTimezone: null,
  studioTimezone: "UTC",
});

export function useBookingWorkspace() {
  return useContext(BookingWorkspaceContext);
}

type SlotViewContextValue = {
  period: DayPeriod;
  setPeriod: (value: DayPeriod) => void;
};

const SlotViewContext = createContext<SlotViewContextValue>({
  period: "all",
  setPeriod: () => {},
});

const emptySubscribe = () => () => {};

function useDetectedBrowserZone(): string | null {
  return useSyncExternalStore(
    emptySubscribe,
    () => {
      try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
      } catch {
        return null;
      }
    },
    () => null,
  );
}

export function toTwelveHour(wallClock24: string): string {
  const [hourText, minuteText] = wallClock24.split(":");
  const hour = Number(hourText);
  if (!Number.isFinite(hour) || minuteText === undefined) {
    return wallClock24;
  }
  const suffix = hour >= 12 ? "PM" : "AM";
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${hour12}:${minuteText} ${suffix}`;
}

function formatIsoInZone(
  iso: string,
  timezone: string,
  use12Hour: boolean,
): string | null {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: use12Hour,
    }).format(new Date(iso));
  } catch {
    return null;
  }
}

export function BookingWorkspaceShell({
  studioTimezone,
  currentHref,
  defaultClockFormat = "24h",
  children,
}: {
  studioTimezone: string;
  currentHref: string;
  defaultClockFormat?: ClockFormat;
  children: ReactNode;
}) {
  const [pendingTarget, setPendingTarget] = useState<{
    fromHref: string;
    toHref: string;
  } | null>(null);
  const [use12Hour, setUse12Hour] = useState(defaultClockFormat === "12h");
  const [showVisitorZone, setShowVisitorZone] = useState(false);
  const visitorTimezone = useDetectedBrowserZone();

  const isNavigating =
    pendingTarget !== null &&
    pendingTarget.fromHref === currentHref &&
    pendingTarget.toHref !== currentHref;

  function handleClickCapture(event: MouseEvent<HTMLDivElement>) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }

    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }

    const anchor = target.closest("a[href]");
    if (!(anchor instanceof HTMLAnchorElement)) {
      return;
    }

    if (anchor.target && anchor.target !== "_self") {
      return;
    }
    if (anchor.hasAttribute("download")) {
      return;
    }

    const rawHref = anchor.getAttribute("href");
    if (!rawHref || !rawHref.startsWith("/")) {
      return;
    }

    const bookRoot = bookHref({});
    if (rawHref === bookRoot || rawHref.startsWith(`${bookRoot}?`)) {
      setPendingTarget({ fromHref: currentHref, toHref: rawHref });
    }
  }

  return (
    <BookingWorkspaceContext.Provider
      value={{
        isNavigating,
        use12Hour,
        setUse12Hour,
        showVisitorZone,
        setShowVisitorZone,
        visitorTimezone,
        studioTimezone,
      }}
    >
      <div
        data-booking-workspace="true"
        data-workspace-pending={isNavigating ? "true" : undefined}
        onClickCapture={handleClickCapture}
        className="relative flex w-full flex-1 flex-col gap-7 px-4 py-8 sm:gap-9 sm:px-6 sm:py-10 lg:px-10 2xl:px-14"
      >
        {isNavigating ? (
          <output
            aria-live="polite"
            className="fixed inset-x-0 top-0 z-40 flex items-center justify-center"
          >
            <span className="h-1 w-full animate-pulse bg-primary/80" />
            <span className="sr-only">Updating available times…</span>
          </output>
        ) : null}

        <div
          className={cn(
            "flex flex-col gap-7 transition-opacity duration-150 sm:gap-8",
            isNavigating && "opacity-75",
          )}
        >
          {children}
        </div>
      </div>
    </BookingWorkspaceContext.Provider>
  );
}

export function SlotViewProvider({
  availablePeriods,
  totalSlots,
  children,
}: {
  availablePeriods: readonly Exclude<DayPeriod, "all">[];
  totalSlots: number;
  children: ReactNode;
}) {
  const { use12Hour, setUse12Hour, showVisitorZone, visitorTimezone } =
    useBookingWorkspace();
  const [period, setPeriod] = useState<DayPeriod>("all");

  const activePeriod =
    period !== "all" && !availablePeriods.includes(period) ? "all" : period;

  const filterOptions: Array<{ id: DayPeriod; label: string }> = [
    { id: "all", label: `All (${totalSlots})` },
    ...availablePeriods.map((item) => ({
      id: item,
      label: item.charAt(0).toUpperCase() + item.slice(1),
    })),
  ];

  return (
    <SlotViewContext.Provider
      value={{
        period: activePeriod,
        setPeriod,
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        {availablePeriods.length > 1 ? (
          <fieldset
            aria-label="Filter time of day"
            className="flex flex-wrap items-center gap-1"
          >
            {filterOptions.map((opt) => {
              const active = activePeriod === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setPeriod(opt.id)}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-xs font-medium transition-all outline-none focus-visible:ring-3 focus-visible:ring-ring",
                    active
                      ? "border-primary bg-primary/15 text-foreground shadow-2xs"
                      : "border-border bg-background/60 text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </fieldset>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
            <Sparkles aria-hidden="true" className="size-3.5 text-chart-2" />
            <span>
              {totalSlots} {totalSlots === 1 ? "open slot" : "open slots"}
            </span>
          </span>
        )}

        <div className="flex items-center gap-1.5">
          {showVisitorZone && visitorTimezone ? (
            <Badge variant="outline" className="gap-1 font-mono text-[10px]">
              <Globe2 aria-hidden="true" className="size-3 text-chart-2" />
              <span>+{visitorTimezone}</span>
            </Badge>
          ) : null}

          <fieldset
            aria-label="Clock format"
            className="inline-flex items-center rounded-lg border border-border bg-background p-0.5 text-xs"
          >
            <button
              type="button"
              aria-pressed={!use12Hour}
              onClick={() => setUse12Hour(false)}
              className={cn(
                "rounded-md px-2 py-0.5 font-mono text-[11px] font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring",
                !use12Hour
                  ? "bg-secondary text-secondary-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              24h
            </button>
            <button
              type="button"
              aria-pressed={use12Hour}
              onClick={() => setUse12Hour(true)}
              className={cn(
                "rounded-md px-2 py-0.5 font-mono text-[11px] font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring",
                use12Hour
                  ? "bg-secondary text-secondary-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              12h
            </button>
          </fieldset>
        </div>
      </div>

      {children}
    </SlotViewContext.Provider>
  );
}

export function SlotListItem({
  slotPeriod,
  children,
}: {
  slotPeriod: Exclude<DayPeriod, "all">;
  children: ReactNode;
}) {
  const { period } = useContext(SlotViewContext);
  if (period !== "all" && period !== slotPeriod) {
    return null;
  }
  return <li>{children}</li>;
}

export function SlotSubmitButton({
  startsIso,
  endsIso,
  starts24,
  ends24,
}: {
  startsIso: string;
  endsIso: string;
  starts24: string;
  ends24: string;
}) {
  const { pending } = useFormStatus();
  const { use12Hour, showVisitorZone, visitorTimezone, studioTimezone } =
    useBookingWorkspace();

  const startLabel = use12Hour ? toTwelveHour(starts24) : starts24;
  const endLabel = use12Hour ? toTwelveHour(ends24) : ends24;

  const visitorDifferent =
    showVisitorZone &&
    visitorTimezone !== null &&
    visitorTimezone !== studioTimezone;
  const visitorStart = visitorDifferent
    ? formatIsoInZone(startsIso, visitorTimezone, use12Hour)
    : null;

  return (
    <Button
      type="submit"
      variant="secondary"
      size="lg"
      disabled={pending}
      aria-busy={pending || undefined}
      className="group h-auto w-full justify-between rounded-xl border border-border/80 bg-background px-3.5 py-2.5 text-sm font-medium tabular-nums transition-all duration-150 hover:-translate-y-0.5 hover:border-primary/60 hover:bg-primary/10 hover:shadow-xs active:translate-y-0"
    >
      <span className="flex flex-col items-start gap-0.5">
        <span className="inline-flex items-center gap-1.5">
          <Clock
            aria-hidden="true"
            className="size-3.5 text-muted-foreground transition-colors group-hover:text-primary"
          />
          <span className="sr-only">
            {pending ? "Please wait, holding" : "Hold"}
          </span>
          <time dateTime={startsIso} className="font-semibold text-foreground">
            {startLabel}
          </time>
          <span aria-hidden="true" className="text-muted-foreground">
            –
          </span>
          <span className="sr-only">to</span>
          <time dateTime={endsIso} className="text-muted-foreground">
            {endLabel}
          </time>
        </span>

        {visitorStart ? (
          <span className="pl-5 font-mono text-[11px] font-normal text-muted-foreground">
            Your time: {visitorStart} ({visitorTimezone})
          </span>
        ) : null}
      </span>

      {pending ? (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-primary">
          <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
          <span>Holding…</span>
        </span>
      ) : (
        <span className="rounded-md bg-secondary/80 px-2 py-0.5 text-xs font-medium text-secondary-foreground transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
          Reserve
        </span>
      )}
    </Button>
  );
}
