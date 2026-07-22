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
