import {
  REMINDER_CLAIM_LEASE_SECONDS,
  REMINDER_MAX_ATTEMPTS,
  REMINDER_SWEEP_BATCH_LIMIT,
} from "@/config/reminders";
import { getDb, type DbExecutor } from "@/db";
import {
  ACTIVE_REMINDER_CHANNELS,
  claimNextDueReminder,
  claimReminderById,
  deleteUnsentRemindersForBooking,
  findReminderById,
  markReminderPermanentlyFailed,
  markReminderSent,
  readReminderDispatchContext,
  releaseReminderClaim,
  type ReminderRow,
} from "@/db/queries/reminders";
