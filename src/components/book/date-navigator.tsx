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

      <div className="grid grid-cols-7 gap-1 text-center">
        {WEEKDAY_HEADERS.map((weekday) => (
          <span
            key={weekday}
            className="py-1 text-[11px] font-medium text-muted-foreground uppercase"
          >
            {weekday}
          </span>
        ))}

        {cells.map((cell) => {
          if (cell.date === null) {
            return <span key={cell.key} aria-hidden="true" className="h-9" />;
          }

          const isSelected = cell.date === date;
          const isToday = cell.date === today;
          const isPast = cell.date < today;
          const isBeyondHorizon = Boolean(maxDate && cell.date > maxDate);

          if ((isPast || isBeyondHorizon) && !isSelected) {
            return (
              <span
                key={cell.key}
                className="inline-flex h-9 items-center justify-center rounded-lg text-xs text-muted-foreground/45 tabular-nums select-none"
              >
                {cell.dayNumber}
              </span>
            );
          }

          return (
            <Link
              key={cell.key}
              href={bookHref({ service: serviceId, date: cell.date })}
              scroll={false}
              aria-current={isSelected ? "date" : undefined}
              aria-label={formatDate(cell.date)}
              className={cn(
                "relative inline-flex h-9 items-center justify-center rounded-lg text-xs font-medium tabular-nums transition-all outline-none focus-visible:ring-3 focus-visible:ring-ring",
                isSelected
                  ? "bg-primary font-semibold text-primary-foreground shadow-2xs"
                  : isToday
                    ? "border border-primary/50 bg-primary/12 text-foreground hover:bg-primary/20"
                    : "border border-border/60 bg-secondary text-secondary-foreground hover:bg-muted",
              )}
            >
              <span>{cell.dayNumber}</span>
              {isToday && !isSelected ? (
                <span
                  aria-hidden="true"
                  className="absolute bottom-1 size-1 rounded-full bg-primary"
                />
              ) : null}
            </Link>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs">
        <span className="font-medium text-foreground">
          <time dateTime={date}>{formatDate(date)}</time>
          {onToday ? (
            <span className="ml-1.5 text-muted-foreground">(today)</span>
          ) : null}
        </span>

        <div className="flex flex-wrap items-center gap-1.5">
          {hasEarlierDay ? (
            <Button asChild variant="outline" size="xs">
              <Link
                href={bookHref({ service: serviceId, date: addDays(date, -1) })}
              >
                Previous day
              </Link>
            </Button>
          ) : null}

          {hasNextDay ? (
            <Button asChild variant="outline" size="xs">
              <Link href={bookHref({ service: serviceId, date: nextDayIso })}>
                Next day
              </Link>
            </Button>
          ) : null}
        </div>
      </div>
    </nav>
  );
}
