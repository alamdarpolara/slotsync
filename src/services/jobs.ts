import { formatStructuredLog } from "@/lib/logger";
import {
  HOLD_EXPIRY_SWEEP_INTERVAL_MS,
  PAYMENT_RECONCILIATION_SWEEP_INTERVAL_MS,
  RECONCILIATION_SWEEP_ADVISORY_LOCK_KEY,
  REFUND_SWEEP_ADVISORY_LOCK_KEY,
  REMINDER_DISPATCH_SWEEP_INTERVAL_MS,
  REMINDER_SWEEP_ADVISORY_LOCK_KEY,
  WEBHOOK_REFUND_SWEEP_INTERVAL_MS,
} from "@/config/jobs";
import {
  tryExpireStaleHoldsWithAdvisoryLock,
  withSweepAdvisoryLock,
  type FlaggedStrandedWebhook,
  type FlaggedStuckPayment,
} from "@/db/queries/jobs";
import {
  sweepStuckCreatedPayments,
  sweepWebhookRetries,
  type StuckPaymentSweepSummary,
  type WebhookRetrySweepSummary,
} from "@/services/payments/reconciliation";
import type { Transport } from "@/services/payments/transport";
import {
  sendDueReminders,
  type ReminderSweepSummary,
} from "@/services/reminders/dispatch";
import type {
  ReminderChannel,
  ReminderChannelType,
} from "@/services/reminders/provider";

export type JobSweepName =
  "holds" | "reminders" | "webhooks_and_refunds" | "payment_reconciliation";

export type JobLogRecord =
  | {
      level: "info";
      event: "job.sweep.completed";
      sweep: JobSweepName;
      timestamp: string;
      durationMs: number;
      counts: Record<string, number | boolean>;
    }
  | {
      level: "warn";
      event: "job.payment.attention_flagged";
      timestamp: string;
      paymentId: string;
      bookingId: string;
      provider: string;
      hasProviderOrder: boolean;
      reason: FlaggedStuckPayment["reason"];
    }
  | {
      level: "warn";
      event: "job.webhook.stranded";
      timestamp: string;
      webhookEventId: string;
      provider: string;
      eventType: string;
      bookingId: string | null;
    }
  | {
      level: "error";
      event: "job.sweep.failed";
      sweep: JobSweepName;
      timestamp: string;
      durationMs: number;
      errorName: string;
    };

export type ScheduledSweepOptions = {
  now?: Date;
  limit?: number;
  transport?: Transport;
  channels?: Partial<Record<ReminderChannelType, ReminderChannel>>;
  log?: (record: JobLogRecord) => void;
};

export type HoldSweepSummary = {
  acquiredLock: boolean;
  expiredCount: number;
};

export type ScheduledSweepReport = {
  holds: HoldSweepSummary;
  reminders: ReminderSweepSummary & { acquiredLock: boolean };
  webhooksAndRefunds: WebhookRetrySweepSummary & { acquiredLock: boolean };
  paymentReconciliation: StuckPaymentSweepSummary & { acquiredLock: boolean };
};

export function serializeJobLogRecord(record: JobLogRecord): string {
  const { level, event, timestamp, ...rest } = record;
  return formatStructuredLog(level, event, rest, new Date(timestamp));
}

async function timedSweep<T>(
  sweep: JobSweepName,
  now: Date,
  log: ((record: JobLogRecord) => void) | undefined,
  run: () => Promise<T>,
  countsOf: (value: T) => Record<string, number | boolean>,
): Promise<T> {
  const started = Date.now();
  try {
    const value = await run();
    log?.({
      level: "info",
      event: "job.sweep.completed",
      sweep,
      timestamp: now.toISOString(),
      durationMs: Math.max(0, Date.now() - started),
      counts: countsOf(value),
    });
    return value;
  } catch (error) {
    log?.({
      level: "error",
      event: "job.sweep.failed",
      sweep,
      timestamp: now.toISOString(),
      durationMs: Math.max(0, Date.now() - started),
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    throw error;
  }
}

export async function runHoldExpirySweep(
  options: Pick<ScheduledSweepOptions, "now" | "log"> = {},
): Promise<HoldSweepSummary> {
  const now = options.now ?? new Date();
  return timedSweep(
    "holds",
    now,
    options.log,
    () => tryExpireStaleHoldsWithAdvisoryLock(now),
    (summary) => ({
      acquiredLock: summary.acquiredLock,
      expiredCount: summary.expiredCount,
    }),
  );
}

export async function runReminderDispatchSweep(
  options: ScheduledSweepOptions = {},
): Promise<ReminderSweepSummary & { acquiredLock: boolean }> {
  const now = options.now ?? new Date();
  return timedSweep(
    "reminders",
    now,
    options.log,
    async () => {
      const locked = await withSweepAdvisoryLock(
        REMINDER_SWEEP_ADVISORY_LOCK_KEY,
        () =>
          sendDueReminders({
            now,
            limit: options.limit,
            transport: options.transport,
            channels: options.channels,
          }),
      );

      if (!locked.acquiredLock) {
        return {
          acquiredLock: false,
          attempted: 0,
          sent: 0,
          retryableFailed: 0,
          permanentlyFailed: 0,
          skipped: 0,
          unconfiguredChannels: [],
          outcomes: [],
        };
      }

      return { ...locked.value, acquiredLock: true };
    },
    (summary) => ({
      acquiredLock: summary.acquiredLock,
      attempted: summary.attempted,
      sent: summary.sent,
      retryableFailed: summary.retryableFailed,
      permanentlyFailed: summary.permanentlyFailed,
      skipped: summary.skipped,
      unconfiguredCount: summary.unconfiguredChannels.length,
    }),
  );
}

export async function runWebhookAndRefundSweep(
  options: ScheduledSweepOptions = {},
): Promise<WebhookRetrySweepSummary & { acquiredLock: boolean }> {
  const now = options.now ?? new Date();
  return timedSweep(
    "webhooks_and_refunds",
    now,
    options.log,
    async () => {
      const locked = await withSweepAdvisoryLock(
        REFUND_SWEEP_ADVISORY_LOCK_KEY,
        () =>
          sweepWebhookRetries({
            now,
            limit: options.limit,
            strandedWebhookLimit: options.limit,
            transport: options.transport,
            onStrandedWebhook: (entry: FlaggedStrandedWebhook) => {
              options.log?.({
                level: "warn",
                event: "job.webhook.stranded",
                timestamp: now.toISOString(),
                webhookEventId: entry.webhookEventId,
                provider: entry.provider,
                eventType: entry.eventType,
                bookingId: entry.bookingId,
              });
            },
          }),
      );

      if (!locked.acquiredLock) {
        return {
          acquiredLock: false,
          refunds: {
            attempted: 0,
            refunded: 0,
            pending: 0,
            inProgress: 0,
            failed: 0,
            outcomes: [],
          },
          strandedWebhooksFlagged: 0,
          strandedWebhooks: [],
        };
      }

      return { ...locked.value, acquiredLock: true };
    },
    (summary) => ({
      acquiredLock: summary.acquiredLock,
      refundsAttempted: summary.refunds.attempted,
      refunded: summary.refunds.refunded,
      refundsPending: summary.refunds.pending,
      refundsFailed: summary.refunds.failed,
      strandedWebhooksFlagged: summary.strandedWebhooksFlagged,
    }),
  );
}

export async function runPaymentReconciliationSweep(
  options: ScheduledSweepOptions = {},
): Promise<StuckPaymentSweepSummary & { acquiredLock: boolean }> {
  const now = options.now ?? new Date();
  return timedSweep(
    "payment_reconciliation",
    now,
    options.log,
    async () => {
      const locked = await withSweepAdvisoryLock(
        RECONCILIATION_SWEEP_ADVISORY_LOCK_KEY,
        () =>
          sweepStuckCreatedPayments({
            now,
            limit: options.limit,
            onAttention: (entry: FlaggedStuckPayment) => {
              options.log?.({
                level: "warn",
                event: "job.payment.attention_flagged",
                timestamp: now.toISOString(),
                paymentId: entry.paymentId,
                bookingId: entry.bookingId,
                provider: entry.provider,
                hasProviderOrder: entry.hasProviderOrder,
                reason: entry.reason,
              });
            },
          }),
      );

      if (!locked.acquiredLock) {
        return {
          acquiredLock: false,
          flaggedCount: 0,
          unpaidOrderCount: 0,
          unclaimedOrderCount: 0,
          flagged: [],
        };
      }

      return { ...locked.value, acquiredLock: true };
    },
    (summary) => ({
      acquiredLock: summary.acquiredLock,
      flaggedCount: summary.flaggedCount,
      unpaidOrderCount: summary.unpaidOrderCount,
      unclaimedOrderCount: summary.unclaimedOrderCount,
    }),
  );
}

export async function runScheduledSweeps(
  options: ScheduledSweepOptions = {},
): Promise<ScheduledSweepReport> {
  const holds = await runHoldExpirySweep(options);
  const reminders = await runReminderDispatchSweep(options);
  const webhooksAndRefunds = await runWebhookAndRefundSweep(options);
  const paymentReconciliation = await runPaymentReconciliationSweep(options);

  return {
    holds,
    reminders,
    webhooksAndRefunds,
    paymentReconciliation,
  };
}

export type SchedulerIntervals = {
  holdExpiryMs?: number;
  reminderDispatchMs?: number;
  webhookRefundMs?: number;
  paymentReconciliationMs?: number;
};

export type StartSchedulerOptions = Omit<ScheduledSweepOptions, "now"> & {
  clock?: () => Date;
  intervals?: SchedulerIntervals;
  runImmediately?: boolean;
};

export type SchedulerHandle = {
  stop(): Promise<void>;
};

export function startScheduler(
  options: StartSchedulerOptions = {},
): SchedulerHandle {
  const clock = options.clock ?? (() => new Date());
  const intervals = {
    holdExpiryMs:
      options.intervals?.holdExpiryMs ?? HOLD_EXPIRY_SWEEP_INTERVAL_MS,
    reminderDispatchMs:
      options.intervals?.reminderDispatchMs ??
      REMINDER_DISPATCH_SWEEP_INTERVAL_MS,
    webhookRefundMs:
      options.intervals?.webhookRefundMs ?? WEBHOOK_REFUND_SWEEP_INTERVAL_MS,
    paymentReconciliationMs:
      options.intervals?.paymentReconciliationMs ??
      PAYMENT_RECONCILIATION_SWEEP_INTERVAL_MS,
  };

  let stopped = false;
  const timers: ReturnType<typeof setInterval>[] = [];
  const activeRuns = new Set<Promise<void>>();

  function scheduleLoop(
    intervalMs: number,
    task: (now: Date) => Promise<unknown>,
  ): void {
    let busy = false;

    const tick = (): void => {
      if (stopped || busy) return;
      busy = true;
      const promise = (async () => {
        try {
          await task(clock());
        } catch {
          // Logged by timedSweep without PII; keep the scheduler loop alive.
        } finally {
          busy = false;
        }
      })();
      activeRuns.add(promise);
      void promise.finally(() => {
        activeRuns.delete(promise);
      });
    };

    if (options.runImmediately !== false) {
      tick();
    }

    const timer = setInterval(tick, intervalMs);
    // Allow clean Node exit when nothing else keeps the event loop open unless running in scripts/run-jobs.mjs.
    timer.unref?.();
    timers.push(timer);
  }

  const baseOptions = {
    limit: options.limit,
    transport: options.transport,
    channels: options.channels,
    log: options.log,
  };

  scheduleLoop(intervals.holdExpiryMs, (now) =>
    runHoldExpirySweep({ ...baseOptions, now }),
  );
  scheduleLoop(intervals.reminderDispatchMs, (now) =>
    runReminderDispatchSweep({ ...baseOptions, now }),
  );
  scheduleLoop(intervals.webhookRefundMs, (now) =>
    runWebhookAndRefundSweep({ ...baseOptions, now }),
  );
  scheduleLoop(intervals.paymentReconciliationMs, (now) =>
    runPaymentReconciliationSweep({ ...baseOptions, now }),
  );

  return {
    async stop(): Promise<void> {
      stopped = true;
      for (const timer of timers) {
        clearInterval(timer);
      }
      timers.length = 0;
      await Promise.allSettled([...activeRuns]);
    },
  };
}

const IN_APP_SCHEDULER_SYMBOL = Symbol.for("slotsync.inAppSchedulerHandle");

type GlobalWithScheduler = typeof globalThis & {
  [IN_APP_SCHEDULER_SYMBOL]?: SchedulerHandle;
};

function defaultStructuredSink(record: JobLogRecord): void {
  const { level, event, timestamp, ...rest } = record;
  const line = formatStructuredLog(level, event, rest, new Date(timestamp));
  if (level === "error") {
    loggerSink("error", line);
  } else if (level === "warn") {
    loggerSink("warn", line);
  } else {
    loggerSink("info", line);
  }
}

import { logger } from "@/lib/logger";

function loggerSink(level: JobLogRecord["level"], line: string): void {
  // Parse fields already scrubbed or emit structured event via logger so src/lib/logger.ts remains sole console caller.
  const parsed = JSON.parse(line) as {
    event: string;
    timestamp?: string;
    level?: string;
    [key: string]: unknown;
  };
  const { event, ...fields } = parsed;
  delete fields.timestamp;
  delete fields.level;
  if (level === "error") {
    logger.error(event, fields);
  } else if (level === "warn") {
    logger.warn(event, fields);
  } else {
    logger.info(event, fields);
  }
}

// Starts the in-process scheduler at most once per Node.js process, surviving hot-reload calls.
export function ensureInAppSchedulerStarted(
  options: StartSchedulerOptions = {},
): { started: boolean; handle: SchedulerHandle } {
  const store = globalThis as GlobalWithScheduler;
  const existing = store[IN_APP_SCHEDULER_SYMBOL];

  if (existing !== undefined) {
    return { started: false, handle: existing };
  }

  const handle = startScheduler({
    log: defaultStructuredSink,
    ...options,
  });
  store[IN_APP_SCHEDULER_SYMBOL] = handle;

  return { started: true, handle };
}

export function isInAppSchedulerRunning(): boolean {
  return (
    (globalThis as GlobalWithScheduler)[IN_APP_SCHEDULER_SYMBOL] !== undefined
  );
}

export async function resetInAppScheduler(): Promise<void> {
  const store = globalThis as GlobalWithScheduler;
  const existing = store[IN_APP_SCHEDULER_SYMBOL];
  store[IN_APP_SCHEDULER_SYMBOL] = undefined;
  if (existing !== undefined) {
    await existing.stop();
  }
}
