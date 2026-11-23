import type { ClockFormat } from "@/config/booking";
import {
  listExceptionBlocksBetween,
  listWeeklyHours,
  type DateExceptionRow,
  type WeeklyHoursRow,
} from "@/db/queries/availability";
import {
  listCalendarWindowBookings,
  type CalendarWindowBooking,
} from "@/db/queries/bookings";
import { addDays, weekdayOf } from "@/lib/dates";
import { formatPrice } from "@/lib/format";
import { rangesOverlap, shiftByMinutes } from "@/lib/ranges";

import type { OfferedService } from "./booking";
import { readBusinessContext } from "./business";
import { localToUtc, utcToLocal } from "./time";

const FORECAST_DAYS = 14;
const CALENDAR_THIRTY_DAYS = 30;
const MINUTES_PER_HOUR = 60;
const MAX_DISPLAY_DOTS_PER_DAY = 8;
const SHORT_WEEKDAYS = [
  "Sun",
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
] as const;
const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export type CalendarDayStatus =
  "no_period" | "booked" | "cancelled" | "taken_or_locked" | "open";

export type CalendarDotTone = "neutral" | "booked" | "taken";

export type DayAvailabilityForecastPoint = {
  date: string;
  shortLabel: string;
  monthShort: string;
  weekdayIndex: number;
  weekdayLabel: string;
  dayNumber: string;
  openSlots: number;
  bookedOrHeldSlots: number;
  bookedCount: number;
  confirmedCount: number;
  lockedCount: number;
  cancelledCount: number;
  totalCapacity: number;
  opennessPct: number;
  calendarStatus: CalendarDayStatus;
  dotTone: CalendarDotTone;
  sessionDots: CalendarDotTone[];
  status: "open" | "limited" | "full" | "closed";
  isSelected: boolean;
  isToday: boolean;
};

export type ThirtyDayScheduleSummary = {
  windowDays: number;
  totalSessions: number;
  openSessions: number;
  bookedSessions: number;
  lockedSessions: number;
  cancelledSessions: number;
  openDaysCount: number;
};

export type ServiceThirtyDaySessionStat = {
  id: string;
  name: string;
  durationMinutes: number;
  formattedPrice: string;
  totalSessions30d: number;
  openSessions30d: number;
  bookings30d: number;
  locked30d: number;
  dotTone: CalendarDotTone;
  isSelected: boolean;
};

export type HourlyOpennessPoint = {
  hour24: number;
  hourLabel: string;
  openCount: number;
  busyCount: number;
  opennessPct: number;
};

export type PeriodCapacityPoint = {
  id: "morning" | "afternoon" | "evening";
  label: string;
  rangeLabel: string;
  openSlots: number;
  totalSlots: number;
  sharePct: number;
};

export type ServiceComparisonPoint = {
  id: string;
  name: string;
  shortName: string;
  durationMinutes: number;
  openSlotsOnDate: number;
  priceMinorUnits: number;
  formattedPrice: string;
  isSelected: boolean;
};

export type SmartSlotRecommendations = {
  earliestOpen: {
    date: string;
    shortDateLabel: string;
    startsIso: string;
    starts24: string;
    ends24: string;
    isSelectedDate: boolean;
  } | null;
  mostOpenDay: {
    date: string;
    shortLabel: string;
    openSlots: number;
  } | null;
  quietestPeriod: "morning" | "afternoon" | "evening" | null;
  eveningOpenSlots: number;
};

export type BookingExperienceSettings = {
  businessTagline: string;
  contactEmail: string;
  contactPhone: string;
  studioLocationText: string;
  bookingBannerText: string;
  studioClosed: boolean;
  studioClosureMessage: string;
  defaultClockFormat: ClockFormat;
  minBookingNoticeMinutes: number;
  maxBookingHorizonDays: number;
  showBookingInsights: boolean;
  showVisitorTimezoneToggle: boolean;
  cancellationPolicyText: string;
};

export type BookingInsights = {
  referenceServiceId: string;
  referenceServiceName: string;
  anchorDate: string;
  today: string;
  horizonLimitDate: string;
  experience: BookingExperienceSettings;
  forecast: DayAvailabilityForecastPoint[];
  days30: DayAvailabilityForecastPoint[];
  thirtyDaySummary: ThirtyDayScheduleSummary;
  serviceSessions30d: ServiceThirtyDaySessionStat[];
  hourlyCurve: HourlyOpennessPoint[];
  periodBreakdown: PeriodCapacityPoint[];
  serviceComparison: ServiceComparisonPoint[];
  recommendations: SmartSlotRecommendations;
};

type LocalWindow = { opensAt: number; closesAt: number };

type ActiveBlockingSpan = {
  serviceId: string;
  status: "confirmed" | "pending";
  rawStartsAt: Date;
  rawEndsAt: Date;
  startsAt: Date;
  endsAt: Date;
};

function minutesOf(wallClock: string): number {
  const [hours, minutes] = wallClock.split(":");
  return Number(hours) * MINUTES_PER_HOUR + Number(minutes);
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function timeOf(minutesFromMidnight: number): string {
  const h = Math.floor(minutesFromMidnight / MINUTES_PER_HOUR);
  const m = minutesFromMidnight % MINUTES_PER_HOUR;
  return `${pad2(h)}:${pad2(m)}`;
}

function shortDateLabelFor(date: string): string {
  const wd = SHORT_WEEKDAYS[weekdayOf(date)] ?? "Day";
  return `${wd} ${Number(date.slice(8, 10))}`;
}

function monthShortFor(date: string): string {
  const monthIdx = Number(date.slice(5, 7)) - 1;
  return SHORT_MONTHS[monthIdx] ?? "Mon";
}

function resolveDayWindows(
  date: string,
  timezone: string,
  weekly: readonly WeeklyHoursRow[],
  exceptionsByDate: ReadonlyMap<string, readonly DateExceptionRow[]>,
  studioClosed: boolean,
): { closed: boolean; windows: LocalWindow[] } {
  if (studioClosed) {
    return { closed: true, windows: [] };
  }

  const exceptions = exceptionsByDate.get(date);
  if (exceptions && exceptions.length > 0) {
    if (
      exceptions.some((row) => row.startsAt === null || row.endsAt === null)
    ) {
      return { closed: true, windows: [] };
    }

    const windows: LocalWindow[] = [];
    for (const row of exceptions) {
      if (!row.startsAt || !row.endsAt) {
        continue;
      }
      const opens = utcToLocal(timezone, row.startsAt);
      const closes = utcToLocal(timezone, row.endsAt);
      if (opens.date !== date) {
        continue;
      }
      if (closes.date !== date) {
        if (closes.date === addDays(date, 1) && closes.time === "00:00") {
          windows.push({ opensAt: minutesOf(opens.time), closesAt: 1440 });
        }
        continue;
      }
      windows.push({
        opensAt: minutesOf(opens.time),
        closesAt: minutesOf(closes.time),
      });
    }
    return { closed: false, windows };
  }

  const wd = weekdayOf(date);
  return {
    closed: false,
    windows: weekly
      .filter((row) => row.weekday === wd)
      .map((row) => ({
        opensAt: minutesOf(row.opens),
        closesAt: minutesOf(row.closes),
      })),
  };
}

type EvaluatedCandidate = {
  startsAt: Date;
  endsAt: Date;
  starts24: string;
  ends24: string;
  hour24: number;
  isOpen: boolean;
  dotTone: CalendarDotTone;
};

function evaluateDayGrid(options: {
  date: string;
  referenceServiceId: string;
  durationMinutes: number;
  slotIntervalMinutes: number;
  timezone: string;
  earliestBookableInstant: Date;
  windows: readonly LocalWindow[];
  occupied: readonly ActiveBlockingSpan[];
}): EvaluatedCandidate[] {
  const {
    date,
    referenceServiceId,
    durationMinutes,
    slotIntervalMinutes,
    timezone,
    earliestBookableInstant,
    windows,
    occupied,
  } = options;

  const seen = new Map<number, EvaluatedCandidate>();

  for (const window of windows) {
    const first =
      Math.ceil(window.opensAt / slotIntervalMinutes) * slotIntervalMinutes;

    for (
      let start = first;
      start + durationMinutes <= window.closesAt;
      start += slotIntervalMinutes
    ) {
      const begins = localToUtc(timezone, date, timeOf(start));
      if (begins.status === "missing") {
        continue;
      }

      const startsAt = begins.instant;
      const endsAt = shiftByMinutes(startsAt, durationMinutes);
      const startsMs = startsAt.getTime();
      if (seen.has(startsMs)) {
        continue;
      }

      const overlapping = occupied.filter((busy) =>
        rangesOverlap(startsAt, endsAt, busy.startsAt, busy.endsAt),
      );
      const inFuture = startsAt >= earliestBookableInstant;
      const free = inFuture && overlapping.length === 0;

      // Session dot tone:
      // - Active pending hold lock OR blocked by another service/buffer -> "taken" (distinct amber)
      // - Confirmed booking matching this service directly -> "booked" (green)
      // - Open unbooked, cancelled, or past notice -> "neutral" (normal neutral color)
      let dotTone: CalendarDotTone = "neutral";
      if (overlapping.some((busy) => busy.status === "pending")) {
        dotTone = "taken";
      } else if (
        overlapping.some(
          (busy) =>
            busy.status === "confirmed" &&
            busy.serviceId === referenceServiceId &&
            rangesOverlap(startsAt, endsAt, busy.rawStartsAt, busy.rawEndsAt),
        )
      ) {
        dotTone = "booked";
      } else if (overlapping.length > 0) {
        dotTone = "taken";
      }

      const endMinutes = start + durationMinutes;
      seen.set(startsMs, {
        startsAt,
        endsAt,
        starts24: timeOf(start),
        ends24: timeOf(endMinutes % 1440),
        hour24: Math.floor(start / 60),
        isOpen: free,
        dotTone,
      });
    }
  }

  return [...seen.values()].sort(
    (a, b) => a.startsAt.getTime() - b.startsAt.getTime(),
  );
}

function summarizeSessionDots(
  candidates: readonly EvaluatedCandidate[],
): CalendarDotTone[] {
  if (candidates.length === 0) {
    return [];
  }
  if (candidates.length <= MAX_DISPLAY_DOTS_PER_DAY) {
    return candidates.map((c) => c.dotTone);
  }

  const sampled: CalendarDotTone[] = [];
  for (let idx = 0; idx < MAX_DISPLAY_DOTS_PER_DAY; idx += 1) {
    const start = Math.floor(
      (idx * candidates.length) / MAX_DISPLAY_DOTS_PER_DAY,
    );
    const end = Math.max(
      start + 1,
      Math.floor(((idx + 1) * candidates.length) / MAX_DISPLAY_DOTS_PER_DAY),
    );
    const slice = candidates.slice(start, end);
    if (slice.some((item) => item.dotTone === "taken")) {
      sampled.push("taken");
    } else if (slice.some((item) => item.dotTone === "booked")) {
      sampled.push("booked");
    } else {
      sampled.push("neutral");
    }
  }
  return sampled;
}

function isLivePendingHold(row: CalendarWindowBooking, now: Date): boolean {
  return (
    row.status === "pending" &&
    row.holdExpiresAt !== null &&
    row.holdExpiresAt > now
  );
}

export async function readBookingInsights(input: {
  services: readonly OfferedService[];
  selectedServiceId: string | null;
  date: string | null;
  today: string | null;
  now?: Date;
}): Promise<BookingInsights | null> {
  const context = await readBusinessContext();
  if (!context.ok || input.today === null) {
    return null;
  }
  const todayIso = input.today;

  const bookableServices = input.services.filter((svc) => svc.bookable);
  const referenceService =
    bookableServices.find((svc) => svc.id === input.selectedServiceId) ??
    bookableServices[0];

  if (!referenceService) {
    return null;
  }

  const now = input.now ?? new Date();
  const {
    timezone,
    slotIntervalMinutes,
    minBookingNoticeMinutes,
    maxBookingHorizonDays,
    businessTagline,
    contactEmail,
    contactPhone,
    studioLocationText,
    bookingBannerText,
    studioClosed,
    studioClosureMessage,
    defaultClockFormat,
    showBookingInsights,
    showVisitorTimezoneToggle,
    cancellationPolicyText,
  } = context.settings;

  const anchorDate =
    input.date && input.date >= input.today ? input.date : input.today;
  const horizonLimitDate = addDays(input.today, maxBookingHorizonDays);

  const unclampedStart =
    anchorDate <= addDays(input.today, FORECAST_DAYS - 1)
      ? input.today
      : anchorDate;
  const windowStart =
    unclampedStart <= horizonLimitDate ? unclampedStart : input.today;

  const rawEnd30 = addDays(windowStart, CALENDAR_THIRTY_DAYS - 1);
  const windowEnd30 =
    rawEnd30 <= horizonLimitDate ? rawEnd30 : horizonLimitDate;
  const thirtyFromTodayEnd = addDays(input.today, CALENDAR_THIRTY_DAYS - 1);

  const minQueryDate = input.today < windowStart ? input.today : windowStart;
  const maxCandidate = anchorDate > windowEnd30 ? anchorDate : windowEnd30;
  const maxQueryDate =
    thirtyFromTodayEnd > maxCandidate ? thirtyFromTodayEnd : maxCandidate;

  const rangeStartUtc = new Date(`${minQueryDate}T00:00:00.000Z`);
  const rangeEndUtc = new Date(`${addDays(maxQueryDate, 2)}T00:00:00.000Z`);

  const [weekly, exceptions, windowBookings] = await Promise.all([
    listWeeklyHours(),
    listExceptionBlocksBetween(minQueryDate, maxQueryDate),
    listCalendarWindowBookings(
      shiftByMinutes(rangeStartUtc, -1440),
      shiftByMinutes(rangeEndUtc, 1440),
    ),
  ]);

  const exceptionsByDate = new Map<string, DateExceptionRow[]>();
  for (const row of exceptions) {
    const bucket = exceptionsByDate.get(row.date) ?? [];
    bucket.push(row);
    exceptionsByDate.set(row.date, bucket);
  }

  const occupied: ActiveBlockingSpan[] = [];
  const confirmedByDate = new Map<string, number>();
  const confirmedForRefByDate = new Map<string, number>();
  const lockedByDate = new Map<string, number>();
  const cancelledByDate = new Map<string, number>();
  const confirmed30dByService = new Map<string, number>();
  const locked30dByService = new Map<string, number>();

  const thirtyDayWindowEnd =
    thirtyFromTodayEnd <= horizonLimitDate
      ? thirtyFromTodayEnd
      : horizonLimitDate;

  for (const row of windowBookings) {
    const localDate = utcToLocal(timezone, row.startsAt).date;
    const inThirtyWindow =
      localDate >= input.today && localDate <= thirtyDayWindowEnd;

    if (row.status === "confirmed") {
      occupied.push({
        serviceId: row.serviceId,
        status: "confirmed",
        rawStartsAt: row.startsAt,
        rawEndsAt: row.endsAt,
        startsAt: shiftByMinutes(row.startsAt, -row.bufferMinutes),
        endsAt: shiftByMinutes(row.endsAt, row.bufferMinutes),
      });
      confirmedByDate.set(localDate, (confirmedByDate.get(localDate) ?? 0) + 1);
      if (row.serviceId === referenceService.id) {
        confirmedForRefByDate.set(
          localDate,
          (confirmedForRefByDate.get(localDate) ?? 0) + 1,
        );
      }
      if (inThirtyWindow) {
        confirmed30dByService.set(
          row.serviceId,
          (confirmed30dByService.get(row.serviceId) ?? 0) + 1,
        );
      }
    } else if (isLivePendingHold(row, now)) {
      occupied.push({
        serviceId: row.serviceId,
        status: "pending",
        rawStartsAt: row.startsAt,
        rawEndsAt: row.endsAt,
        startsAt: shiftByMinutes(row.startsAt, -row.bufferMinutes),
        endsAt: shiftByMinutes(row.endsAt, row.bufferMinutes),
      });
      lockedByDate.set(localDate, (lockedByDate.get(localDate) ?? 0) + 1);
      if (inThirtyWindow) {
        locked30dByService.set(
          row.serviceId,
          (locked30dByService.get(row.serviceId) ?? 0) + 1,
        );
      }
    } else if (row.status === "cancelled") {
      cancelledByDate.set(localDate, (cancelledByDate.get(localDate) ?? 0) + 1);
    }
  }

  const earliestBookableInstant =
    minBookingNoticeMinutes > 0
      ? shiftByMinutes(now, minBookingNoticeMinutes)
      : now;

  const days30: DayAvailabilityForecastPoint[] = [];
  let earliestOpen: SmartSlotRecommendations["earliestOpen"] = null;

  for (let i = 0; i < CALENDAR_THIRTY_DAYS; i += 1) {
    const dayIso = addDays(windowStart, i);
    if (dayIso > horizonLimitDate) {
      break;
    }

    const resolved = resolveDayWindows(
      dayIso,
      timezone,
      weekly,
      exceptionsByDate,
      studioClosed,
    );
    const evaluated =
      resolved.closed || resolved.windows.length === 0
        ? []
        : evaluateDayGrid({
            date: dayIso,
            referenceServiceId: referenceService.id,
            durationMinutes: referenceService.durationMinutes,
            slotIntervalMinutes,
            timezone,
            earliestBookableInstant,
            windows: resolved.windows,
            occupied,
          });

    const totalCapacity = evaluated.length;
    const openCandidates = evaluated.filter((c) => c.isOpen);
    const openSlots = openCandidates.length;
    const bookedOrHeldSlots = Math.max(0, totalCapacity - openSlots);
    const confirmedCount = confirmedByDate.get(dayIso) ?? 0;
    const lockedCount = lockedByDate.get(dayIso) ?? 0;
    const cancelledCount = cancelledByDate.get(dayIso) ?? 0;
    const bookedCount = confirmedForRefByDate.get(dayIso) ?? 0;
    const opennessPct =
      totalCapacity > 0 ? Math.round((openSlots / totalCapacity) * 100) : 0;

    if (earliestOpen === null && openCandidates[0]) {
      earliestOpen = {
        date: dayIso,
        shortDateLabel: shortDateLabelFor(dayIso),
        startsIso: openCandidates[0].startsAt.toISOString(),
        starts24: openCandidates[0].starts24,
        ends24: openCandidates[0].ends24,
        isSelectedDate: dayIso === anchorDate,
      };
    }

    const hasOccupiedCandidate = evaluated.some((c) => c.dotTone !== "neutral");

    // Status-based calendar color classification:
    // 1. No booking period (closed weekday, closed exception, studio closed, 0 windows) -> neutral
    // 2. Already taken (0 open slots left due to bookings/holds) or currently locked (live hold) -> taken_or_locked (amber)
    // 3. Booked (confirmed bookings on this date while open slots remain) -> booked (green)
    // 4. Cancelled (cancelled bookings with no active confirmed/locked bookings) -> cancelled (neutral)
    // 5. Open with no bookings yet -> open (neutral)
    let calendarStatus: CalendarDayStatus;
    let dotTone: CalendarDotTone;

    if (resolved.closed || totalCapacity === 0) {
      calendarStatus = "no_period";
      dotTone = "neutral";
    } else if (lockedCount > 0 || (openSlots === 0 && hasOccupiedCandidate)) {
      calendarStatus = "taken_or_locked";
      dotTone = "taken";
    } else if (confirmedCount > 0) {
      calendarStatus = "booked";
      dotTone = "booked";
    } else if (cancelledCount > 0) {
      calendarStatus = "cancelled";
      dotTone = "neutral";
    } else {
      calendarStatus = "open";
      dotTone = "neutral";
    }

    const status: DayAvailabilityForecastPoint["status"] =
      resolved.closed || totalCapacity === 0
        ? "closed"
        : openSlots === 0
          ? "full"
          : opennessPct <= 35
            ? "limited"
            : "open";
    const wdIndex = weekdayOf(dayIso);

    days30.push({
      date: dayIso,
      shortLabel: shortDateLabelFor(dayIso),
      monthShort: monthShortFor(dayIso),
      weekdayIndex: wdIndex,
      weekdayLabel: SHORT_WEEKDAYS[wdIndex] ?? "Day",
      dayNumber: dayIso.slice(8, 10),
      openSlots,
      bookedOrHeldSlots,
      bookedCount,
      confirmedCount,
      lockedCount,
      cancelledCount,
      totalCapacity,
      opennessPct,
      calendarStatus,
      dotTone,
      sessionDots: summarizeSessionDots(evaluated),
      status,
      isSelected: dayIso === anchorDate,
      isToday: dayIso === input.today,
    });
  }

  const forecast = days30.slice(0, FORECAST_DAYS);

  const thirtyDaySummary: ThirtyDayScheduleSummary = {
    windowDays: days30.length,
    totalSessions: days30.reduce((sum, day) => sum + day.totalCapacity, 0),
    openSessions: days30.reduce((sum, day) => sum + day.openSlots, 0),
    bookedSessions: days30.reduce((sum, day) => sum + day.bookedCount, 0),
    lockedSessions: days30.reduce((sum, day) => sum + day.lockedCount, 0),
    cancelledSessions: days30.reduce((sum, day) => sum + day.cancelledCount, 0),
    openDaysCount: days30.filter((day) => day.openSlots > 0).length,
  };

  const serviceSessions30d: ServiceThirtyDaySessionStat[] = bookableServices
    .slice(0, 6)
    .map((svc) => {
      let totalSessions30d = 0;
      let openSessions30d = 0;

      if (svc.id === referenceService.id && windowStart === todayIso) {
        totalSessions30d = thirtyDaySummary.totalSessions;
        openSessions30d = thirtyDaySummary.openSessions;
      } else {
        for (let i = 0; i < CALENDAR_THIRTY_DAYS; i += 1) {
          const dayIso = addDays(todayIso, i);
          if (dayIso > horizonLimitDate) {
            break;
          }
          const resolved = resolveDayWindows(
            dayIso,
            timezone,
            weekly,
            exceptionsByDate,
            studioClosed,
          );
          if (resolved.closed || resolved.windows.length === 0) {
            continue;
          }
          const grid = evaluateDayGrid({
            date: dayIso,
            referenceServiceId: svc.id,
            durationMinutes: svc.durationMinutes,
            slotIntervalMinutes,
            timezone,
            earliestBookableInstant,
            windows: resolved.windows,
            occupied,
          });
          totalSessions30d += grid.length;
          openSessions30d += grid.filter((item) => item.isOpen).length;
        }
      }

      const bookings30d = confirmed30dByService.get(svc.id) ?? 0;
      const locked30d = locked30dByService.get(svc.id) ?? 0;
      const svcDotTone: CalendarDotTone =
        locked30d > 0 || (totalSessions30d > 0 && openSessions30d === 0)
          ? "taken"
          : bookings30d > 0
            ? "booked"
            : "neutral";

      return {
        id: svc.id,
        name: svc.name,
        durationMinutes: svc.durationMinutes,
        formattedPrice:
          formatPrice(svc.price, svc.currency) ?? "Price unavailable",
        totalSessions30d,
        openSessions30d,
        bookings30d,
        locked30d,
        dotTone: svcDotTone,
        isSelected: svc.id === referenceService.id,
      };
    });

  const anchorWindows = resolveDayWindows(
    anchorDate,
    timezone,
    weekly,
    exceptionsByDate,
    studioClosed,
  );
  const anchorEvaluated =
    anchorWindows.closed || anchorWindows.windows.length === 0
      ? []
      : evaluateDayGrid({
          date: anchorDate,
          referenceServiceId: referenceService.id,
          durationMinutes: referenceService.durationMinutes,
          slotIntervalMinutes,
          timezone,
          earliestBookableInstant,
          windows: anchorWindows.windows,
          occupied,
        });

  const hourlyMap = new Map<number, { open: number; busy: number }>();
  for (const item of anchorEvaluated) {
    const entry = hourlyMap.get(item.hour24) ?? { open: 0, busy: 0 };
    if (item.isOpen) {
      entry.open += 1;
    } else {
      entry.busy += 1;
    }
    hourlyMap.set(item.hour24, entry);
  }

  const sortedHours = [...hourlyMap.keys()].sort((a, b) => a - b);
  const hourlyCurve: HourlyOpennessPoint[] = sortedHours.map((hour24) => {
    const counts = hourlyMap.get(hour24) ?? { open: 0, busy: 0 };
    const total = counts.open + counts.busy;
    return {
      hour24,
      hourLabel: `${pad2(hour24)}:00`,
      openCount: counts.open,
      busyCount: counts.busy,
      opennessPct: total > 0 ? Math.round((counts.open / total) * 100) : 0,
    };
  });

  const periodBuckets: Record<
    "morning" | "afternoon" | "evening",
    { open: number; total: number }
  > = {
    morning: { open: 0, total: 0 },
    afternoon: { open: 0, total: 0 },
    evening: { open: 0, total: 0 },
  };

  for (const item of anchorEvaluated) {
    const key =
      item.hour24 < 12 ? "morning" : item.hour24 < 17 ? "afternoon" : "evening";
    periodBuckets[key].total += 1;
    if (item.isOpen) {
      periodBuckets[key].open += 1;
    }
  }

  const totalOpenOnAnchor =
    periodBuckets.morning.open +
    periodBuckets.afternoon.open +
    periodBuckets.evening.open;

  const periodBreakdown: PeriodCapacityPoint[] = (
    [
      { id: "morning", label: "Morning", rangeLabel: "Before 12:00" },
      { id: "afternoon", label: "Afternoon", rangeLabel: "12:00–16:59" },
      { id: "evening", label: "Evening", rangeLabel: "17:00+" },
    ] as const
  ).map((meta) => ({
    ...meta,
    openSlots: periodBuckets[meta.id].open,
    totalSlots: periodBuckets[meta.id].total,
    sharePct:
      totalOpenOnAnchor > 0
        ? Math.round((periodBuckets[meta.id].open / totalOpenOnAnchor) * 100)
        : 0,
  }));

  const serviceComparison: ServiceComparisonPoint[] = bookableServices
    .slice(0, 6)
    .map((svc) => {
      const grid =
        anchorWindows.closed || anchorWindows.windows.length === 0
          ? []
          : evaluateDayGrid({
              date: anchorDate,
              referenceServiceId: svc.id,
              durationMinutes: svc.durationMinutes,
              slotIntervalMinutes,
              timezone,
              earliestBookableInstant,
              windows: anchorWindows.windows,
              occupied,
            });
      const openSlotsOnDate = grid.filter((c) => c.isOpen).length;

      return {
        id: svc.id,
        name: svc.name,
        shortName:
          svc.name.length > 18 ? `${svc.name.slice(0, 16)}…` : svc.name,
        durationMinutes: svc.durationMinutes,
        openSlotsOnDate,
        priceMinorUnits: svc.price,
        formattedPrice:
          formatPrice(svc.price, svc.currency) ?? "Price unavailable",
        isSelected: svc.id === referenceService.id,
      };
    });

  const mostOpenCandidate = [...forecast]
    .filter((pt) => pt.openSlots > 0)
    .sort((a, b) => b.openSlots - a.openSlots)[0];

  const nonZeroPeriods = periodBreakdown
    .filter((p) => p.openSlots > 0)
    .sort((a, b) => b.openSlots - a.openSlots);

  return {
    referenceServiceId: referenceService.id,
    referenceServiceName: referenceService.name,
    anchorDate,
    today: input.today,
    horizonLimitDate,
    experience: {
      businessTagline,
      contactEmail,
      contactPhone,
      studioLocationText,
      bookingBannerText,
      studioClosed,
      studioClosureMessage,
      defaultClockFormat,
      minBookingNoticeMinutes,
      maxBookingHorizonDays,
      showBookingInsights,
      showVisitorTimezoneToggle,
      cancellationPolicyText,
    },
    forecast,
    days30,
    thirtyDaySummary,
    serviceSessions30d,
    hourlyCurve,
    periodBreakdown,
    serviceComparison,
    recommendations: {
      earliestOpen,
      mostOpenDay: mostOpenCandidate
        ? {
            date: mostOpenCandidate.date,
            shortLabel: mostOpenCandidate.shortLabel,
            openSlots: mostOpenCandidate.openSlots,
          }
        : null,
      quietestPeriod: nonZeroPeriods[0]?.id ?? null,
      eveningOpenSlots: periodBuckets.evening.open,
    },
  };
}
