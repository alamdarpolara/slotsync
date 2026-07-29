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

  return (
    <Card
      size="sm"
      data-smart-concierge="true"
      className="border-border bg-card shadow-2xs"
    >
      <CardContent className="flex flex-col gap-3 pt-1">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {earliestOpen && formattedEarliestStart ? (
              <div className="inline-flex items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs">
                <Zap aria-hidden="true" className="size-3.5 text-chart-2" />
                <span className="text-muted-foreground">Next open:</span>
                <span className="font-mono font-semibold text-foreground">
                  {earliestOpen.shortDateLabel} · {formattedEarliestStart}
                </span>
                {!earliestOpen.isSelectedDate ? (
                  <Button asChild size="xs" variant="secondary">
                    <Link
                      href={bookHref({
                        service: referenceServiceId,
                        date: earliestOpen.date,
                      })}
                    >
                      Jump
                    </Link>
                  </Button>
                ) : (
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {earliestOpen.date === insights.today
                      ? "Today"
                      : "Selected"}
                  </Badge>
                )}
              </div>
            ) : null}

            {mostOpenDay ? (
              <div className="inline-flex items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs">
                <Sparkles
                  aria-hidden="true"
                  className="size-3.5 text-chart-1"
                />
                <span className="text-muted-foreground">Best day:</span>
                <span className="font-mono font-semibold text-foreground">
                  {mostOpenDay.shortLabel} ({mostOpenDay.openSlots} open)
                </span>
                {mostOpenDay.date !== anchorDate ? (
                  <Button asChild size="xs" variant="ghost">
                    <Link
                      href={bookHref({
                        service: referenceServiceId,
                        date: mostOpenDay.date,
                      })}
                    >
                      View
                    </Link>
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>

          {hydrated ? (
            <div className="flex flex-wrap items-center gap-2">
              {canOfferVisitorZone ? (
                <Button
                  type="button"
                  size="xs"
                  variant={showVisitorZone ? "default" : "outline"}
                  aria-pressed={showVisitorZone}
                  onClick={() => setShowVisitorZone(!showVisitorZone)}
                  className="gap-1.5"
                >
                  <Globe2 aria-hidden="true" className="size-3.5" />
                  <span>{visitorTimezone}</span>
                </Button>
              ) : null}

              {earliestOpen ? (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={handleDownloadPlanningIcs}
                  className="gap-1.5"
                >
                  <CalendarPlus aria-hidden="true" className="size-3.5" />
                  <span>.ics</span>
                </Button>
              ) : null}

              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => void handleCopyDeepLink()}
                className="gap-1.5"
              >
                {copiedLink ? (
                  <Check aria-hidden="true" className="size-3.5 text-chart-2" />
                ) : (
                  <Share2 aria-hidden="true" className="size-3.5" />
                )}
                <span>{copiedLink ? "Copied" : "Share"}</span>
              </Button>
            </div>
          ) : null}
        </div>

        {hasStudioDetails ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5 text-xs text-muted-foreground">
            {experience.studioLocationText ? (
              <span className="inline-flex items-center gap-1.5 text-foreground">
                <MapPin aria-hidden="true" className="size-3.5 text-primary" />
                <span>{experience.studioLocationText}</span>
              </span>
            ) : (
              <span />
            )}

            <div className="flex flex-wrap items-center gap-3 font-mono text-[11px]">
              {experience.contactEmail ? (
                <span className="inline-flex items-center gap-1">
                  <Mail aria-hidden="true" className="size-3" />
                  <span>{experience.contactEmail}</span>
                </span>
              ) : null}
              {experience.contactPhone ? (
                <span className="inline-flex items-center gap-1">
                  <Phone aria-hidden="true" className="size-3" />
                  <span>{experience.contactPhone}</span>
                </span>
              ) : null}
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
