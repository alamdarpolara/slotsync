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

