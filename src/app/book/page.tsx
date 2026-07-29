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
      : null;

  const tagline = insights?.experience.businessTagline?.trim() ?? "";
  const bannerText = insights?.experience.bookingBannerText?.trim() ?? "";
  const studioClosed = insights?.experience.studioClosed ?? false;
  const closureMessage =
    insights?.experience.studioClosureMessage?.trim() ?? "";
  const defaultClockFormat = insights?.experience.defaultClockFormat ?? "24h";

  return (
    <>
      <Toaster />

      <BookingWorkspaceShell
        key={defaultClockFormat}
        studioTimezone={page.business.timezone}
        currentHref={bookHref({
          service: page.selected ? page.selected.id : undefined,
          date: page.date,
        })}
        defaultClockFormat={defaultClockFormat}
      >
        <header className="flex flex-col gap-4 border-b border-border pb-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <Link
                href="/"
                className="inline-flex items-center gap-2 text-xs font-semibold tracking-widest text-foreground uppercase transition-opacity outline-none hover:opacity-85 focus-visible:ring-3 focus-visible:ring-ring"
              >
                <span className="inline-flex size-6 items-center justify-center rounded-lg border border-primary/35 bg-primary/14 font-heading text-xs font-bold text-primary">
                  {page.business.name.slice(0, 1).toUpperCase()}
                </span>
                <span>{page.business.name}</span>
              </Link>
              <Badge variant="outline" className="font-mono text-[11px]">
                {page.business.timezone}
              </Badge>
              {studioClosed ? (
                <Badge variant="destructive">Temporarily closed</Badge>
              ) : null}
            </div>
            <ThemeToggle showLabel />
          </div>

          <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
            <div className="flex flex-col gap-1.5">
              <h1 className="text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
                Book a time
              </h1>
              {tagline ? (
                <p className="max-w-2xl text-sm text-muted-foreground sm:text-base">
                  {tagline}
                </p>
              ) : null}
            </div>

            <div className="w-full lg:max-w-md">
              <BookingStepper currentStep={1} />
            </div>
          </div>
        </header>

        {studioClosed ? (
          <section
            aria-label="Studio temporary closure notice"
            data-studio-closed-banner="true"
            className="flex items-start gap-3 rounded-2xl border border-destructive/45 bg-destructive/12 p-4 text-sm text-foreground shadow-2xs"
          >
            <PauseCircle
              aria-hidden="true"
              className="mt-0.5 size-5 shrink-0 text-destructive"
            />
            <div className="space-y-1">
              <p className="font-semibold text-foreground">
                {page.business.name} is temporarily paused for new bookings
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground sm:text-sm">
                {closureMessage ||
                  "New public appointments are currently paused. Existing confirmed bookings remain scheduled as planned."}
              </p>
            </div>
          </section>
        ) : null}

        {bannerText ? (
          <section
            aria-label="Studio announcement"
            data-booking-banner="true"
            className="flex items-start gap-3 rounded-2xl border border-primary/35 bg-primary/10 p-3.5 text-sm text-foreground shadow-2xs"
          >
            <Megaphone
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-primary"
            />
            <p className="text-xs leading-relaxed text-foreground sm:text-sm">
              {bannerText}
            </p>
          </section>
        ) : null}

        {refusalCopy ? <RefusalNotice copy={refusalCopy} /> : null}

        {insights ? (
          <SmartBookingConcierge
            businessName={page.business.name}
            studioTimezone={page.business.timezone}
            holdMinutes={page.holdMinutes}
            selectedDurationMinutes={page.selected?.durationMinutes ?? 30}
            insights={insights}
          />
        ) : null}

        {day ? (
          <div className="grid items-start gap-5 lg:grid-cols-12">
            <div className="lg:col-span-4 xl:col-span-3">
              <ServicePicker
                services={page.services}
                date={page.date}
                selectedId={page.selected ? page.selected.id : null}
                compact
              />
            </div>

            <div className="lg:col-span-4 xl:col-span-4">
              <DateNavigator {...day} />
            </div>

            <div className="lg:col-span-4 xl:col-span-5">
              {page.state === "slots" ? (
                <SlotList
                  slots={page.slots}
                  timezone={page.business.timezone}
                  serviceId={day.serviceId}
                  date={day.date}
                  holdMinutes={page.holdMinutes ?? undefined}
                  action={hold}
                />
              ) : dayCopy ? (
                <DayNotice copy={dayCopy} />
              ) : null}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            <ServicePicker
              services={page.services}
              date={page.date}
              selectedId={page.selected ? page.selected.id : null}
            />
            {dayCopy ? <DayNotice copy={dayCopy} /> : null}
          </div>
        )}

        {insights ? (
          <BookingGithubCalendar
            insights={insights}
            studioTimezone={page.business.timezone}
          />
        ) : null}
      </BookingWorkspaceShell>
    </>
  );
}
