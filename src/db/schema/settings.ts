import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  integer,
  pgEnum,
  pgTable,
  text,
} from "drizzle-orm/pg-core";

import { timestamps } from "./helpers";

export const paymentRegion = pgEnum("payment_region", ["india", "worldwide"]);

// Single-row table: a boolean primary key admits exactly one settings row.
export const businessSettings = pgTable(
  "business_settings",
  {
    id: boolean("id").primaryKey().default(true),
    businessName: text("business_name").notNull(),
    businessTagline: text("business_tagline").notNull().default(""),
    contactEmail: text("contact_email").notNull().default(""),
    contactPhone: text("contact_phone").notNull().default(""),
    studioLocationText: text("studio_location_text").notNull().default(""),
    bookingBannerText: text("booking_banner_text").notNull().default(""),
    studioClosed: boolean("studio_closed").notNull().default(false),
    studioClosureMessage: text("studio_closure_message").notNull().default(""),
    // IANA identifier such as Asia/Kolkata; the Zod layer and AT TIME ZONE reject bad values.
    timezone: text("timezone").notNull(),
    paymentRegion: paymentRegion("payment_region")
      .notNull()
      .default("worldwide"),
    defaultClockFormat: text("default_clock_format").notNull().default("24h"),
    slotIntervalMinutes: integer("slot_interval_minutes").notNull(),
    holdMinutes: integer("hold_minutes").notNull(),
    minBookingNoticeMinutes: integer("min_booking_notice_minutes")
      .notNull()
      .default(0),
    maxBookingHorizonDays: integer("max_booking_horizon_days")
      .notNull()
      .default(90),
    showBookingInsights: boolean("show_booking_insights")
      .notNull()
      .default(true),
    showVisitorTimezoneToggle: boolean("show_visitor_timezone_toggle")
      .notNull()
      .default(true),
    emailRemindersEnabled: boolean("email_reminders_enabled")
      .notNull()
      .default(true),
    whatsappRemindersEnabled: boolean("whatsapp_reminders_enabled")
      .notNull()
      .default(true),
    cancellationPolicyText: text("cancellation_policy_text")
      .notNull()
      .default(""),
    ...timestamps(),
  },
  (table) => [
    check(
      "business_settings_slot_interval_minutes_sane",
      sql`${table.slotIntervalMinutes} > 0 AND ${table.slotIntervalMinutes} <= 1440`,
    ),
    check(
      "business_settings_hold_minutes_positive",
      sql`${table.holdMinutes} > 0`,
    ),
    check(
      "business_settings_default_clock_format_valid",
      sql`${table.defaultClockFormat} IN ('24h', '12h')`,
    ),
    check(
      "business_settings_min_notice_range",
      sql`${table.minBookingNoticeMinutes} >= 0 AND ${table.minBookingNoticeMinutes} <= 10080`,
    ),
    check(
      "business_settings_max_horizon_range",
      sql`${table.maxBookingHorizonDays} >= 7 AND ${table.maxBookingHorizonDays} <= 365`,
    ),
  ],
);
