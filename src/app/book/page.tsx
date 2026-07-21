import { Megaphone, PauseCircle } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { SmartBookingConcierge } from "@/components/book/booking-concierge";
import { BookingStepper } from "@/components/book/booking-stepper";
import { DateNavigator } from "@/components/book/date-navigator";
import { DayNotice } from "@/components/book/day-notice";
import { BookingGithubCalendar } from "@/components/book/github-availability-calendar";
import { RefusalNotice } from "@/components/book/refusal-notice";
import { ServicePicker } from "@/components/book/service-picker";
import { SlotList } from "@/components/book/slot-list";
import { BookingWorkspaceShell } from "@/components/book/slot-picker-client";
import { copyFor, noticeCopyFor } from "@/components/book/state-copy";
import { StateMessage } from "@/components/state-message";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Toaster } from "@/components/ui/sonner";
import { bookHref } from "@/lib/links";
import { readBookingPage } from "@/services/booking";
import { readBookingInsights } from "@/services/booking-insights";
import { readBookQuery } from "@/validation/book";

import { hold } from "./actions/hold";

export const metadata: Metadata = {
  title: "Book a time",
  description:
    "Choose a service, hold an open time slot, and complete payment on the next step.",
};

type BookPageProps = Readonly<{
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}>;

export default async function BookPage({ searchParams }: BookPageProps) {
  await connection();

  const page = await readBookingPage(readBookQuery(await searchParams));

  if (page.business === null) {
    const copy = copyFor("not_configured");

    return <StateMessage title={copy.title} description={copy.description} />;
  }

  if (page.state === "no_services") {
    const copy = copyFor(page.state);

    return <StateMessage title={copy.title} description={copy.description} />;
  }

  if (page.state === "service_not_found") {
    notFound();
  }

  const insights = await readBookingInsights({
    services: page.services,
    selectedServiceId: page.selected ? page.selected.id : null,
    date: page.date,
    today: page.today,
  });

  const dayCopy =
    page.state === "picker" || page.state === "slots"
      ? null
      : copyFor(page.state);

  const refusalCopy = page.notice === null ? null : noticeCopyFor(page.notice);

  const day =
    page.state !== "service_degraded" &&
    page.selected !== null &&
    page.date !== null &&
    page.today !== null &&
    page.zoneLabel !== null
      ? {
          serviceId: page.selected.id,
          date: page.date,
          today: page.today,
          zoneLabel: page.zoneLabel,
          maxDate: insights?.horizonLimitDate ?? null,
        }
