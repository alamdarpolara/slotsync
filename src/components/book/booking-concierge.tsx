"use client";

import {
  CalendarPlus,
  Check,
  Globe2,
  Mail,
  MapPin,
  Phone,
  Share2,
  Sparkles,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { bookHref } from "@/lib/links";
import type { BookingInsights } from "@/services/booking-insights";

import { toTwelveHour, useBookingWorkspace } from "./slot-picker-client";

const emptySubscribe = () => () => {};

function useIsHydrated(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
}

function buildIcsTimestamp(iso: string): string {
  return new Date(iso)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

function escapeIcsValue(raw: string): string {
  return raw
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

export function SmartBookingConcierge({
  businessName,
  studioTimezone,
  holdMinutes,
  selectedDurationMinutes,
  insights,
}: {
  businessName: string;
  studioTimezone: string;
  holdMinutes: number | null;
  selectedDurationMinutes: number;
  insights: BookingInsights;
}) {
  const hydrated = useIsHydrated();
  const [copiedLink, setCopiedLink] = useState(false);
  const { use12Hour, showVisitorZone, setShowVisitorZone, visitorTimezone } =
    useBookingWorkspace();

  const { experience, recommendations, referenceServiceId, anchorDate } =
    insights;
  const { earliestOpen, mostOpenDay } = recommendations;

  const canOfferVisitorZone =
    hydrated &&
    experience.showVisitorTimezoneToggle &&
    visitorTimezone !== null &&
    visitorTimezone !== studioTimezone;

  const formattedEarliestStart = earliestOpen
    ? use12Hour
      ? toTwelveHour(earliestOpen.starts24)
      : earliestOpen.starts24
    : null;

