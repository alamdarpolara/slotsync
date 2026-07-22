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
