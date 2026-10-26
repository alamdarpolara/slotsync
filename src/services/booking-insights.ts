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
