import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";

import {
  REMINDER_LEAD_MINUTES,
  REMINDER_MIN_LEAD_MINUTES,
} from "@/config/reminders";
import { getDb, type DbExecutor } from "@/db";
import { bookings, businessSettings, reminders, services } from "@/db/schema";

export type ReminderRow = typeof reminders.$inferSelect;
export type ReminderType = ReminderRow["type"];

export const ACTIVE_REMINDER_CHANNELS: readonly ReminderType[] = [
  "email",
  "whatsapp",
];
