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
import type { Transport } from "@/services/payments/transport";

import {
  ReminderConfigurationError,
  type ReminderChannel,
  type ReminderChannelType,
  type ReminderFailure,
  type ReminderFailureReason,
  type ReminderSendRequest,
} from "./provider";
import { createResendEmailProvider } from "./resend";
import { createWhatsAppReminderProvider } from "./whatsapp";

export type ReminderDispatchOptions = {
  now?: Date;
  transport?: Transport;
  channels?: Partial<Record<ReminderChannelType, ReminderChannel>>;
};

export type ReminderSweepOptions = ReminderDispatchOptions & {
  limit?: number;
};

export type ReminderSkipReason =
  | "booking_not_confirmed"
  | "business_not_configured"
  | "channel_not_configured";

export type ReminderDispatchOutcome =
  | {
      status: "sent";
      reminderId: string;
      bookingId: string;
      channel: ReminderChannelType;
      providerMessageId: string;
      attempts: number;
    }
  | {
      status: "already_sent";
      reminderId: string;
      bookingId: string;
      channel: ReminderChannelType;
      providerMessageId: string;
    }
  | {
      status: "already_failed";
      reminderId: string;
      bookingId: string;
      channel: ReminderChannelType;
      code: string;
    }
  | {
      status: "not_due";
      reminderId: string;
      bookingId: string;
      channel: ReminderChannelType;
      scheduledAt: Date;
    }
  | {
      status: "in_progress";
      reminderId: string;
      bookingId: string;
      channel: ReminderChannelType;
    }
  | {
      status: "not_found";
      reminderId: string;
    }
  | {
      status: "skipped";
      reason: ReminderSkipReason;
      reminderId: string;
      bookingId: string;
      channel: ReminderChannelType;
    }
  | {
      status: "retryable_failure";
      reason: ReminderFailureReason;
      code: string;
      reminderId: string;
      bookingId: string;
      channel: ReminderChannelType;
      attempts: number;
    }
  | {
      status: "permanently_failed";
      code: string;
      reminderId: string;
      bookingId: string;
      channel: ReminderChannelType;
      attempts: number;
    };

export type ReminderSweepSummary = {
  attempted: number;
  sent: number;
  retryableFailed: number;
  permanentlyFailed: number;
  skipped: number;
  unconfiguredChannels: ReminderChannelType[];
  outcomes: ReminderDispatchOutcome[];
};

export type ResolvedReminderChannel =
  | { ok: true; channel: ReminderChannel }
  | { ok: false; failure: ReminderFailure };

export function resolveReminderChannel(
  type: ReminderChannelType,
  options: ReminderDispatchOptions = {},
): ResolvedReminderChannel {
  const injected = options.channels?.[type];
  if (injected) {
    return { ok: true, channel: injected };
  }

  try {
    if (type === "email") {
      return {
        ok: true,
        channel: createResendEmailProvider({ transport: options.transport }),
      };
    }

    return {
      ok: true,
      channel: createWhatsAppReminderProvider({ transport: options.transport }),
    };
  } catch (error) {
    if (error instanceof ReminderConfigurationError) {
      return {
        ok: false,
        failure: {
          reason: "not_configured",
          code: "not_configured",
          message: error.message,
        },
      };
    }
    throw error;
  }
}
