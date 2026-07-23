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

