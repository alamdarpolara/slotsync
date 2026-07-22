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

  async function handleCopyDeepLink() {
    const relative = bookHref({
      service: referenceServiceId,
      date: anchorDate,
    });
    const fullUrl =
      typeof window !== "undefined"
        ? `${window.location.origin}${relative}`
        : relative;

    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedLink(true);
      toast.success("Booking link copied.");
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      toast.error("Unable to copy booking link.");
    }
  }

  function handleDownloadPlanningIcs() {
    if (!earliestOpen || typeof window === "undefined") {
      return;
    }

    const startDate = new Date(earliestOpen.startsIso);
    const endDate = new Date(
      startDate.getTime() + selectedDurationMinutes * 60_000,
    );
    const uid = `concierge-preview-${referenceServiceId}-${startDate.getTime()}@slotsync`;
    const stamp = buildIcsTimestamp(new Date().toISOString());

    const icsLines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//SlotSync//Booking//EN",
      "CALSCALE:GREGORIAN",
      "BEGIN:VEVENT",
      `UID:${uid}`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${buildIcsTimestamp(startDate.toISOString())}`,
      `DTEND:${buildIcsTimestamp(endDate.toISOString())}`,
      `SUMMARY:${escapeIcsValue(`${insights.referenceServiceName} (${businessName})`)}`,
      ...(experience.studioLocationText
        ? [`LOCATION:${escapeIcsValue(experience.studioLocationText)}`]
        : []),
      `DESCRIPTION:${escapeIcsValue(`${businessName} (${holdMinutes ?? 10}m hold).`)}`,
      "STATUS:TENTATIVE",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    const blob = new Blob([icsLines], {
      type: "text/calendar;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${businessName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-slot-preview.ics`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast.success("Calendar preview downloaded.");
  }

  const hasStudioDetails = Boolean(
    experience.studioLocationText ||
    experience.contactEmail ||
    experience.contactPhone,
  );

