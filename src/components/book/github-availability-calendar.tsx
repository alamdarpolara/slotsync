"use client";

import { CalendarDays, Layers } from "lucide-react";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate, formatDuration } from "@/lib/format";
import { bookHref } from "@/lib/links";
import { cn } from "@/lib/utils";
import type {
  BookingInsights,
  CalendarDotTone,
  DayAvailabilityForecastPoint,
} from "@/services/booking-insights";

const emptySubscribe = () => () => {};

function useIsHydrated(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
}

const TILE_CLASS_BY_TONE: Record<CalendarDotTone, string> = {
  neutral: "gh-status-neutral",
  booked: "gh-status-booked",
  taken: "gh-status-taken",
};

const DOT_CLASS_BY_TONE: Record<CalendarDotTone, string> = {
  neutral: "gh-dot-neutral",
  booked: "gh-dot-booked",
  taken: "gh-dot-taken",
};

function dayPrimaryLabel(day: DayAvailabilityForecastPoint): string {
  switch (day.calendarStatus) {
    case "no_period":
      return "No sessions";
    case "taken_or_locked":
      return day.openSlots === 0
        ? "All taken"
        : `${day.lockedCount} locked · ${day.openSlots} open`;
    case "booked":
      return `${day.confirmedCount} booked · ${day.openSlots} open`;
    case "cancelled":
      return `${day.openSlots}/${day.totalCapacity} open`;
    case "open":
      return `${day.openSlots}/${day.totalCapacity} open`;
  }
}

function daySecondaryLabel(day: DayAvailabilityForecastPoint): string {
  switch (day.calendarStatus) {
    case "no_period":
      return "Closed";
    case "taken_or_locked":
      return day.lockedCount > 0 ? "Currently locked" : "Already taken";
    case "booked":
      return "Booked";
    case "cancelled":
      return "Cancelled";
    case "open":
      return "Available";
  }
}

function dayAriaSummary(day: DayAvailabilityForecastPoint): string {
  return `${formatDate(day.date)}: ${daySecondaryLabel(day)}, ${dayPrimaryLabel(day)}`;
}

export function BookingGithubCalendar({
  insights,
  studioTimezone,
}: {
  insights: BookingInsights;
  studioTimezone: string;
}) {
  const hydrated = useIsHydrated();
  const [windowMode, setWindowMode] = useState<"14d" | "30d">("14d");

  if (!insights.experience.showBookingInsights) {
    return null;
  }

  const displayedDays =
    windowMode === "30d" ? insights.days30 : insights.forecast;
  const { thirtyDaySummary, serviceSessions30d, referenceServiceId } = insights;

  if (displayedDays.length === 0) {
    return null;
  }

  return (
    <section
      aria-label="Session availability and bookings calendar"
      data-github-availability-calendar="true"
      className="flex flex-col gap-4"
    >
      <Card className="border-border bg-card shadow-2xs">
        <CardHeader className="border-b border-border pb-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle className="flex flex-wrap items-center gap-2 text-base font-semibold text-foreground">
              <CalendarDays
                aria-hidden="true"
                className="size-4 text-primary"
              />
              <span>{insights.referenceServiceName}</span>
              <Badge variant="outline" className="font-mono text-[11px]">
                {thirtyDaySummary.openSessions}/{thirtyDaySummary.totalSessions}{" "}
                open · {thirtyDaySummary.bookedSessions} booked ·{" "}
                {studioTimezone}
              </Badge>
            </CardTitle>

            <div className="flex flex-wrap items-center gap-2">
              {hydrated && insights.days30.length > insights.forecast.length ? (
                <fieldset
                  aria-label="Calendar range"
                  className="inline-flex items-center rounded-lg border border-border bg-background p-0.5"
                >
                  <Button
                    type="button"
                    size="xs"
                    variant={windowMode === "14d" ? "secondary" : "ghost"}
                    aria-pressed={windowMode === "14d"}
                    onClick={() => setWindowMode("14d")}
                  >
                    14 days
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant={windowMode === "30d" ? "secondary" : "ghost"}
                    aria-pressed={windowMode === "30d"}
                    onClick={() => setWindowMode("30d")}
                  >
                    {insights.days30.length} days
                  </Button>
                </fieldset>
              ) : (
                <Badge variant="secondary" className="font-mono text-[11px]">
                  {displayedDays.length} days
                </Badge>
              )}
            </div>
          </div>
        </CardHeader>

        <CardContent className="flex flex-col gap-4 pt-4">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 md:grid-cols-7">
            {displayedDays.map((day) => {
              const href = bookHref({
                service: referenceServiceId,
                date: day.date,
              });

              return (
                <Link
                  key={day.date}
                  href={href}
                  scroll={false}
                  aria-current={day.isSelected ? "date" : undefined}
                  aria-label={dayAriaSummary(day)}
                  data-gh-day={day.date}
                  data-gh-status={day.calendarStatus}
                  data-gh-tone={day.dotTone}
                  className={cn(
                    "group flex flex-col justify-between gap-2 rounded-xl border p-2.5 text-left transition-all outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring",
                    TILE_CLASS_BY_TONE[day.dotTone],
                    day.isSelected
                      ? "ring-2 ring-ring"
                      : "hover:-translate-y-0.5 hover:shadow-xs",
                  )}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="font-mono text-[11px] font-semibold text-foreground">
                      {day.weekdayLabel} {Number(day.dayNumber)}
                    </span>
                    <span
                      aria-hidden="true"
                      className={cn(
                        "size-2.5 shrink-0 rounded-full ring-1 ring-border/60",
                        DOT_CLASS_BY_TONE[day.dotTone],
                      )}
                    />
                  </div>

                  <div className="space-y-1">
                    <p className="font-mono text-xs font-semibold text-foreground tabular-nums">
                      {dayPrimaryLabel(day)}
                    </p>
                    <p className="font-mono text-[10px] text-muted-foreground">
                      {daySecondaryLabel(day)}
                    </p>

                    {day.sessionDots.length > 0 ? (
                      <div
                        aria-hidden="true"
                        className="flex flex-wrap items-center gap-1 pt-0.5"
                      >
                        {day.sessionDots.map((dot, idx) => (
                          <span
                            key={`${day.date}-${idx}`}
                            className={cn(
                              "size-1.5 rounded-full",
                              DOT_CLASS_BY_TONE[dot],
                            )}
                          />
                        ))}
                      </div>
                    ) : null}
                  </div>
                </Link>
              );
            })}
          </div>

          <div
            aria-label="Calendar status legend"
            className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border pt-3 font-mono text-[11px] text-muted-foreground"
          >
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="gh-dot-neutral size-2.5 rounded-full border border-border"
              />
              <span>No booking period</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="gh-dot-booked size-2.5 rounded-full border border-border"
              />
              <span>Booked</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="gh-dot-neutral size-2.5 rounded-full border border-border"
              />
              <span>Cancelled</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="gh-dot-taken size-2.5 rounded-full border border-border"
              />
              <span>Taken / Locked</span>
            </span>
          </div>

          {serviceSessions30d.length > 0 ? (
            <div className="space-y-2 border-t border-border pt-3">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                <Layers aria-hidden="true" className="size-3.5 text-primary" />
                <span>Next 30 days by session type</span>
              </p>

              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {serviceSessions30d.map((svc) => (
                  <Link
                    key={svc.id}
                    href={bookHref({
                      service: svc.id,
                      date: insights.anchorDate,
                    })}
                    scroll={false}
                    className={cn(
                      "flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-xs transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring",
                      svc.isSelected
                        ? "border-primary/45 bg-primary/10 text-foreground"
                        : "border-border bg-background text-foreground hover:bg-muted",
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden="true"
                        className={cn(
                          "size-2.5 shrink-0 rounded-full",
                          DOT_CLASS_BY_TONE[svc.dotTone],
                        )}
                      />
                      <div className="min-w-0">
                        <p className="truncate font-medium text-foreground">
                          {svc.name}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {formatDuration(svc.durationMinutes)} ·{" "}
                          {svc.formattedPrice}
                        </p>
                      </div>
                    </div>

                    <div className="shrink-0 text-right font-mono text-[11px] tabular-nums">
                      <p className="font-semibold text-foreground">
                        {svc.openSessions30d}/{svc.totalSessions30d} open
                      </p>
                      <p className="text-muted-foreground">
                        {svc.bookings30d} booked
                        {svc.locked30d > 0 ? ` · ${svc.locked30d} locked` : ""}
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </section>
  );
}
