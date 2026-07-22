import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { addDays, weekdayOf } from "@/lib/dates";
import { formatDate } from "@/lib/format";
import { bookHref } from "@/lib/links";
import { cn } from "@/lib/utils";

const WEEKDAY_HEADERS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;

function daysInMonthUtc(year: number, monthIndexZero: number): number {
  return new Date(Date.UTC(year, monthIndexZero + 1, 0, 12, 0, 0)).getUTCDate();
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function buildMonthDescriptor(
  date: string,
  today: string,
  maxDate?: string | null,
) {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const monthIndex = month - 1;
  const totalDays = daysInMonthUtc(year, monthIndex);
  const firstDay = `${year}-${pad2(month)}-01`;
  const leadingBlanks = weekdayOf(firstDay);

  const monthHeading = new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${firstDay}T12:00:00Z`));

  const cells: Array<{ key: string; date: string | null; dayNumber: number }> =
    [];

  for (let i = 0; i < leadingBlanks; i += 1) {
    cells.push({ key: `blank-start-${i}`, date: null, dayNumber: 0 });
  }

  for (let dayNum = 1; dayNum <= totalDays; dayNum += 1) {
    const iso = `${year}-${pad2(month)}-${pad2(dayNum)}`;
    cells.push({ key: iso, date: iso, dayNumber: dayNum });
  }

  while (cells.length % 7 !== 0) {
    cells.push({
      key: `blank-end-${cells.length}`,
      date: null,
      dayNumber: 0,
    });
  }

  const prevMonthDate = new Date(Date.UTC(year, monthIndex - 1, 1, 12, 0, 0));
  const prevYear = prevMonthDate.getUTCFullYear();
  const prevMonth = prevMonthDate.getUTCMonth() + 1;
  const prevLastDay = `${prevYear}-${pad2(prevMonth)}-${pad2(
    daysInMonthUtc(prevYear, prevMonth - 1),
  )}`;
  const prevTarget =
    prevLastDay < today
      ? null
      : `${prevYear}-${pad2(prevMonth)}-01` < today
        ? today
        : `${prevYear}-${pad2(prevMonth)}-01`;

  const nextMonthDate = new Date(Date.UTC(year, monthIndex + 1, 1, 12, 0, 0));
  const rawNextTarget = `${nextMonthDate.getUTCFullYear()}-${pad2(
    nextMonthDate.getUTCMonth() + 1,
  )}-01`;
  const nextTarget = maxDate && rawNextTarget > maxDate ? null : rawNextTarget;

  return { monthHeading, cells, prevTarget, nextTarget };
}

export function DateNavigator({
  serviceId,
  date,
  today,
  maxDate = null,
}: {
  serviceId: string;
  date: string;
  today: string;
  zoneLabel?: string;
  maxDate?: string | null;
}) {
  const onToday = date === today;
  const hasEarlierDay = date > today;
  const nextDayIso = addDays(date, 1);
  const hasNextDay = !maxDate || nextDayIso <= maxDate;
  const { monthHeading, cells, prevTarget, nextTarget } = buildMonthDescriptor(
    date,
    today,
    maxDate,
  );

  return (
    <nav
      aria-labelledby="choose-a-day"
      className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-2xs sm:p-5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <h2
            id="choose-a-day"
            className="text-xs font-medium tracking-widest text-muted-foreground uppercase"
          >
            Choose a day
          </h2>
          <p className="font-heading text-base font-semibold text-foreground">
            {monthHeading}
          </p>
        </div>

        <div className="flex items-center gap-1">
          {prevTarget ? (
            <Button asChild variant="outline" size="icon-sm">
              <Link
                href={bookHref({ service: serviceId, date: prevTarget })}
                aria-label="Previous month"
              >
                <ChevronLeft aria-hidden="true" className="size-4" />
              </Link>
            </Button>
          ) : null}

          {!onToday ? (
            <Button asChild variant="ghost" size="xs">
              <Link href={bookHref({ service: serviceId, date: today })}>
                Today
              </Link>
            </Button>
          ) : null}

          {nextTarget ? (
            <Button asChild variant="outline" size="icon-sm">
              <Link
                href={bookHref({ service: serviceId, date: nextTarget })}
                aria-label="Next month"
              >
                <ChevronRight aria-hidden="true" className="size-4" />
              </Link>
            </Button>
          ) : null}
        </div>
      </div>

