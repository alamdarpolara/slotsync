import { eq } from "drizzle-orm";

import type { ClockFormat, PaymentRegion } from "@/config/booking";
import { getDb, type DbExecutor } from "@/db";
import {
  ensureSchemaMigrated,
  isUndefinedSchemaError,
} from "@/db/auto-migrate";
import { classifyWriteError, insertedRow } from "@/db/errors";
import { businessSettings } from "@/db/schema";

export type BusinessSettingsRow = typeof businessSettings.$inferSelect;

export type UpsertBusinessSettingsInput = {
  businessName: string;
  businessTagline: string;
  contactEmail: string;
  contactPhone: string;
  studioLocationText: string;
  bookingBannerText: string;
  studioClosed: boolean;
  studioClosureMessage: string;
  timezone: string;
  paymentRegion: PaymentRegion;
  defaultClockFormat: ClockFormat;
  slotIntervalMinutes: number;
  holdMinutes: number;
  minBookingNoticeMinutes: number;
  maxBookingHorizonDays: number;
  showBookingInsights: boolean;
  showVisitorTimezoneToggle: boolean;
  emailRemindersEnabled: boolean;
  whatsappRemindersEnabled: boolean;
  cancellationPolicyText: string;
};

// Single-row table, no singleton constraint yet: limit(1) reads whichever row is there.
// If a newly pulled migration added columns that the local database has not applied yet (SQLSTATE
// 42703 / 42P01), self-heal once on the default pool executor and retry transparently.
export async function getSettings(
  executor: DbExecutor = getDb(),
): Promise<BusinessSettingsRow | undefined> {
  try {
    const [row] = await executor.select().from(businessSettings).limit(1);

    return row;
  } catch (error) {
    if (executor === getDb() && isUndefinedSchemaError(error)) {
      await ensureSchemaMigrated();
      const [row] = await executor.select().from(businessSettings).limit(1);

      return row;
    }

    throw error;
  }
}

export const readBusinessSettings = getSettings;

export async function upsertSettings(
  input: UpsertBusinessSettingsInput,
  executor: DbExecutor = getDb(),
): Promise<BusinessSettingsRow> {
  try {
    const existing = await getSettings(executor);

    if (existing !== undefined) {
      const [updated] = await executor
        .update(businessSettings)
        .set({
          businessName: input.businessName,
          businessTagline: input.businessTagline,
          contactEmail: input.contactEmail,
          contactPhone: input.contactPhone,
          studioLocationText: input.studioLocationText,
          bookingBannerText: input.bookingBannerText,
          studioClosed: input.studioClosed,
          studioClosureMessage: input.studioClosureMessage,
          timezone: input.timezone,
          paymentRegion: input.paymentRegion,
          defaultClockFormat: input.defaultClockFormat,
          slotIntervalMinutes: input.slotIntervalMinutes,
          holdMinutes: input.holdMinutes,
          minBookingNoticeMinutes: input.minBookingNoticeMinutes,
          maxBookingHorizonDays: input.maxBookingHorizonDays,
          showBookingInsights: input.showBookingInsights,
          showVisitorTimezoneToggle: input.showVisitorTimezoneToggle,
          emailRemindersEnabled: input.emailRemindersEnabled,
          whatsappRemindersEnabled: input.whatsappRemindersEnabled,
          cancellationPolicyText: input.cancellationPolicyText,
        })
        .where(eq(businessSettings.id, existing.id))
        .returning();

      return updated ?? existing;
    }

    const inserted = await executor
      .insert(businessSettings)
      .values({
        businessName: input.businessName,
        businessTagline: input.businessTagline,
        contactEmail: input.contactEmail,
        contactPhone: input.contactPhone,
        studioLocationText: input.studioLocationText,
        bookingBannerText: input.bookingBannerText,
        studioClosed: input.studioClosed,
        studioClosureMessage: input.studioClosureMessage,
        timezone: input.timezone,
        paymentRegion: input.paymentRegion,
        defaultClockFormat: input.defaultClockFormat,
        slotIntervalMinutes: input.slotIntervalMinutes,
        holdMinutes: input.holdMinutes,
        minBookingNoticeMinutes: input.minBookingNoticeMinutes,
        maxBookingHorizonDays: input.maxBookingHorizonDays,
        showBookingInsights: input.showBookingInsights,
        showVisitorTimezoneToggle: input.showVisitorTimezoneToggle,
        emailRemindersEnabled: input.emailRemindersEnabled,
        whatsappRemindersEnabled: input.whatsappRemindersEnabled,
        cancellationPolicyText: input.cancellationPolicyText,
      })
      .returning();

    return insertedRow(inserted, "business settings insert");
  } catch (error) {
    throw classifyWriteError(error);
  }
}
