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
