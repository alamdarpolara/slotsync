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

type ClaimPreparation =
  | {
      kind: "ready";
      claimed: ReminderRow;
      channel: ReminderChannel;
      request: ReminderSendRequest;
    }
  | { kind: "done"; outcome: ReminderDispatchOutcome };

async function prepareClaimedReminder(
  claimed: ReminderRow,
  now: Date,
  options: ReminderDispatchOptions,
  executor: DbExecutor,
): Promise<ClaimPreparation> {
  const ctx = await readReminderDispatchContext(claimed.bookingId, executor);

  if (!ctx || ctx.bookingStatus !== "confirmed") {
    await deleteUnsentRemindersForBooking(claimed.bookingId, executor);
    return {
      kind: "done",
      outcome: {
        status: "skipped",
        reason: "booking_not_confirmed",
        reminderId: claimed.id,
        bookingId: claimed.bookingId,
        channel: claimed.type,
      },
    };
  }

  if (ctx.startsAt.getTime() <= now.getTime()) {
    await markReminderPermanentlyFailed(
      claimed.id,
      "appointment_passed",
      now,
      executor,
    );
    return {
      kind: "done",
      outcome: {
        status: "permanently_failed",
        code: "appointment_passed",
        reminderId: claimed.id,
        bookingId: claimed.bookingId,
        channel: claimed.type,
        attempts: claimed.attempts,
      },
    };
  }

  if (!ctx.businessName || !ctx.businessTimezone) {
    await releaseReminderClaim(
      claimed.id,
      { revertAttempt: true, now },
      executor,
    );
    return {
      kind: "done",
      outcome: {
        status: "skipped",
        reason: "business_not_configured",
        reminderId: claimed.id,
        bookingId: claimed.bookingId,
        channel: claimed.type,
      },
    };
  }

  const channelEnabled =
    claimed.type === "email"
      ? ctx.emailRemindersEnabled
      : ctx.whatsappRemindersEnabled;

  const resolved = channelEnabled
    ? resolveReminderChannel(claimed.type, options)
    : ({ ok: false } as const);
  if (!resolved.ok) {
    await releaseReminderClaim(
      claimed.id,
      { revertAttempt: true, now },
      executor,
    );
    return {
      kind: "done",
      outcome: {
        status: "skipped",
        reason: "channel_not_configured",
        reminderId: claimed.id,
        bookingId: claimed.bookingId,
        channel: claimed.type,
      },
    };
  }

  return {
    kind: "ready",
    claimed,
    channel: resolved.channel,
    request: {
      reminderId: claimed.id,
      bookingId: claimed.bookingId,
      businessName: ctx.businessName,
      businessTimezone: ctx.businessTimezone,
      serviceName: ctx.serviceName,
      startsAt: ctx.startsAt,
      endsAt: ctx.endsAt,
      customerName: ctx.customerName ?? "",
      customerEmail: ctx.customerEmail ?? "",
      customerPhone: ctx.customerPhone ?? "",
    },
  };
}

async function finishClaimedReminder(
  ready: Extract<ClaimPreparation, { kind: "ready" }>,
  options: ReminderDispatchOptions,
): Promise<ReminderDispatchOutcome> {
  const { claimed, channel, request } = ready;

  // Send strictly outside any database transaction so no connection or row lock spans HTTP.
  const result = await channel.sendReminder(request);
  const finishedAt = options.now ?? new Date();

  if (result.ok) {
    const providerMessageId = result.delivery.providerMessageId;
    await getDb().transaction(async (executor) => {
      await markReminderSent(
        claimed.id,
        providerMessageId,
        finishedAt,
        executor,
      );
    });

    return {
      status: "sent",
      reminderId: claimed.id,
      bookingId: claimed.bookingId,
      channel: claimed.type,
      providerMessageId,
      attempts: claimed.attempts,
    };
  }

  const { failure } = result;

  if (failure.reason === "not_configured") {
    await getDb().transaction(async (executor) => {
      await releaseReminderClaim(
        claimed.id,
        { revertAttempt: true, now: finishedAt },
        executor,
      );
    });
    return {
      status: "skipped",
      reason: "channel_not_configured",
      reminderId: claimed.id,
      bookingId: claimed.bookingId,
      channel: claimed.type,
    };
  }

  if (failure.reason === "refused") {
    await getDb().transaction(async (executor) => {
      await markReminderPermanentlyFailed(
        claimed.id,
        failure.code,
        finishedAt,
        executor,
      );
    });
    return {
      status: "permanently_failed",
      code: failure.code,
      reminderId: claimed.id,
      bookingId: claimed.bookingId,
      channel: claimed.type,
      attempts: claimed.attempts,
    };
  }

  if (
    failure.reason === "malformed" &&
    claimed.attempts >= REMINDER_MAX_ATTEMPTS
  ) {
    await getDb().transaction(async (executor) => {
      await markReminderPermanentlyFailed(
        claimed.id,
        "malformed_exhausted",
        finishedAt,
        executor,
      );
    });
    return {
      status: "permanently_failed",
      code: "malformed_exhausted",
      reminderId: claimed.id,
      bookingId: claimed.bookingId,
      channel: claimed.type,
      attempts: claimed.attempts,
    };
  }

  await getDb().transaction(async (executor) => {
    await releaseReminderClaim(
      claimed.id,
      { revertAttempt: false, now: finishedAt },
      executor,
    );
  });

  return {
    status: "retryable_failure",
    reason: failure.reason,
    code: failure.code,
    reminderId: claimed.id,
    bookingId: claimed.bookingId,
    channel: claimed.type,
    attempts: claimed.attempts,
  };
}

function outcomeForUnclaimedReminder(
  reminderId: string,
  row: ReminderRow | undefined,
  now: Date,
): ReminderDispatchOutcome {
  if (!row) {
    return { status: "not_found", reminderId };
  }

  if (row.sentAt !== null && row.providerMessageId !== null) {
    return {
      status: "already_sent",
      reminderId: row.id,
      bookingId: row.bookingId,
      channel: row.type,
      providerMessageId: row.providerMessageId,
    };
  }

  if (row.failedAt !== null && row.failureCode !== null) {
    return {
      status: "already_failed",
      reminderId: row.id,
      bookingId: row.bookingId,
      channel: row.type,
      code: row.failureCode,
    };
  }

  if (row.scheduledAt.getTime() > now.getTime()) {
    return {
      status: "not_due",
      reminderId: row.id,
      bookingId: row.bookingId,
      channel: row.type,
      scheduledAt: row.scheduledAt,
    };
  }

  return {
    status: "in_progress",
    reminderId: row.id,
    bookingId: row.bookingId,
    channel: row.type,
  };
}

export async function dispatchReminder(
  reminderId: string,
  options: ReminderDispatchOptions = {},
): Promise<ReminderDispatchOutcome> {
  const now = options.now ?? new Date();
  const staleBefore = new Date(
    now.getTime() - REMINDER_CLAIM_LEASE_SECONDS * 1_000,
  );

  const preparation = await getDb().transaction(
    async (executor): Promise<ClaimPreparation> => {
      const claimed = await claimReminderById(
        reminderId,
        now,
        staleBefore,
        executor,
      );
      if (!claimed) {
        const current = await findReminderById(reminderId, executor);
        return {
          kind: "done",
          outcome: outcomeForUnclaimedReminder(reminderId, current, now),
        };
      }

      return prepareClaimedReminder(claimed, now, options, executor);
    },
  );

  if (preparation.kind === "done") {
    return preparation.outcome;
  }

  return finishClaimedReminder(preparation, options);
}

export async function sendDueReminders(
  options: ReminderSweepOptions = {},
): Promise<ReminderSweepSummary> {
  const now = options.now ?? new Date();
  const staleBefore = new Date(
    now.getTime() - REMINDER_CLAIM_LEASE_SECONDS * 1_000,
  );
  const rawLimit = options.limit ?? REMINDER_SWEEP_BATCH_LIMIT;
  const limit =
    Number.isInteger(rawLimit) && rawLimit > 0
      ? Math.min(rawLimit, REMINDER_SWEEP_BATCH_LIMIT)
      : REMINDER_SWEEP_BATCH_LIMIT;

  const configuredChannels: ReminderChannelType[] = [];
  const unconfiguredChannels: ReminderChannelType[] = [];

  for (const channel of ACTIVE_REMINDER_CHANNELS) {
    if (resolveReminderChannel(channel, options).ok) {
      configuredChannels.push(channel);
    } else {
      unconfiguredChannels.push(channel);
    }
  }

  const summary: ReminderSweepSummary = {
    attempted: 0,
    sent: 0,
    retryableFailed: 0,
    permanentlyFailed: 0,
    skipped: 0,
    unconfiguredChannels,
    outcomes: [],
  };

  if (configuredChannels.length === 0) {
    return summary;
  }

  const seenIds: string[] = [];

  for (let i = 0; i < limit; i += 1) {
    const preparation = await getDb().transaction(
      async (executor): Promise<ClaimPreparation | null> => {
        const claimed = await claimNextDueReminder(
          {
            now,
            staleBefore,
            channels: configuredChannels,
            excludeIds: seenIds,
          },
          executor,
        );
        if (!claimed) {
          return null;
        }
        seenIds.push(claimed.id);
        return prepareClaimedReminder(claimed, now, options, executor);
      },
    );

    if (preparation === null) {
      break;
    }

    summary.attempted += 1;
    const outcome =
      preparation.kind === "done"
        ? preparation.outcome
        : await finishClaimedReminder(preparation, options);

    summary.outcomes.push(outcome);

    if (outcome.status === "sent") {
      summary.sent += 1;
    } else if (outcome.status === "retryable_failure") {
      summary.retryableFailed += 1;
    } else if (outcome.status === "permanently_failed") {
      summary.permanentlyFailed += 1;
    } else if (outcome.status === "skipped") {
      summary.skipped += 1;
    }
  }

  return summary;
}
