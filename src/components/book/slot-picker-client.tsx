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
