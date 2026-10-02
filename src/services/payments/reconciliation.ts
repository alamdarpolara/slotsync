import {
  JOBS_SWEEP_BATCH_LIMIT,
  STUCK_CREATED_PAYMENT_AGE_MS,
  UNPROCESSED_WEBHOOK_AGE_MS,
} from "@/config/jobs";
import { getDb } from "@/db";
import {
  flagStuckCreatedPayments,
  flagStrandedWebhookEvents,
  type FlaggedStrandedWebhook,
  type FlaggedStuckPayment,
} from "@/db/queries/jobs";

import {
  sweepRequiredRefunds,
  type RefundSweepOptions,
  type RefundSweepSummary,
} from "./refunds";

export type StuckPaymentSweepOptions = {
  now?: Date;
  limit?: number;
  onAttention?: (entry: FlaggedStuckPayment) => void;
};

export type StuckPaymentSweepSummary = {
  flaggedCount: number;
  unpaidOrderCount: number;
  unclaimedOrderCount: number;
  flagged: FlaggedStuckPayment[];
};

export type WebhookRetrySweepOptions = RefundSweepOptions & {
  strandedWebhookLimit?: number;
  onStrandedWebhook?: (entry: FlaggedStrandedWebhook) => void;
};

export type WebhookRetrySweepSummary = {
  refunds: RefundSweepSummary;
  strandedWebhooksFlagged: number;
  strandedWebhooks: FlaggedStrandedWebhook[];
};

function boundedBatchLimit(raw: number | undefined): number {
  return raw !== undefined && Number.isInteger(raw) && raw > 0
    ? Math.min(raw, JOBS_SWEEP_BATCH_LIMIT)
    : JOBS_SWEEP_BATCH_LIMIT;
}

// Reconcile status='created' payments whose hold has ended and whose 30-minute Checkout window elapsed.
// Never confirms a booking or marks a payment captured; flags each row once for human review.
export async function sweepStuckCreatedPayments(
  options: StuckPaymentSweepOptions = {},
): Promise<StuckPaymentSweepSummary> {
  const now = options.now ?? new Date();
  const createdBefore = new Date(now.getTime() - STUCK_CREATED_PAYMENT_AGE_MS);
  const limit = boundedBatchLimit(options.limit);

  const flagged = await getDb().transaction((executor) =>
    flagStuckCreatedPayments({ now, createdBefore, limit }, executor),
  );

  let unpaidOrderCount = 0;
  let unclaimedOrderCount = 0;

  for (const entry of flagged) {
    if (entry.reason === "hold_ended_order_unpaid") {
      unpaidOrderCount += 1;
    } else {
      unclaimedOrderCount += 1;
    }
    options.onAttention?.(entry);
  }

  return {
    flaggedCount: flagged.length,
    unpaidOrderCount,
    unclaimedOrderCount,
    flagged,
  };
}

// Retry captured+refund_required refunds and retire stranded unprocessed webhook_events rows.
export async function sweepWebhookRetries(
  options: WebhookRetrySweepOptions = {},
): Promise<WebhookRetrySweepSummary> {
  const now = options.now ?? new Date();
  const createdBefore = new Date(now.getTime() - UNPROCESSED_WEBHOOK_AGE_MS);
  const limit = boundedBatchLimit(
    options.strandedWebhookLimit ?? options.limit,
  );

  const refunds = await sweepRequiredRefunds({ ...options, now });
  const strandedWebhooks = await getDb().transaction((executor) =>
    flagStrandedWebhookEvents({ now, createdBefore, limit }, executor),
  );

  for (const entry of strandedWebhooks) {
    options.onStrandedWebhook?.(entry);
  }

  return {
    refunds,
    strandedWebhooksFlagged: strandedWebhooks.length,
    strandedWebhooks,
  };
}
