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
