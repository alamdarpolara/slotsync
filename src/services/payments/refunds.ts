import {
  REFUND_CLAIM_LEASE_SECONDS,
  REFUND_SWEEP_BATCH_LIMIT,
} from "@/config/payments";
import { getDb } from "@/db";
import type { PaymentRow } from "@/db/queries/payments";
import {
  claimPaymentForRefund,
  findPaymentById,
  findPaymentByOrder,
  listClaimableRefundIds,
  recordPendingRefund,
  releaseRefundClaim,
  settleClaimedRefund,
} from "@/db/queries/refunds";

import type {
  PaymentProvider,
  ProviderName,
  RefundFailureReason,
} from "./provider";
import { providerForName } from "./routing";
import type { Transport } from "./transport";

export type RefundOptions = {
  now?: Date;
  transport?: Transport;
};

export type RefundSnapshot = {
  paymentId: string;
  bookingId: string;
  provider: ProviderName;
  providerPaymentId: string;
  providerRefundId: string | null;
  amount: number;
  currency: string;
  attempt: number;
};

export type CompletedRefundSnapshot = Omit<
  RefundSnapshot,
  "providerRefundId"
> & {
  providerRefundId: string;
};

export type RefundOutcome =
  | { status: "refunded"; payment: CompletedRefundSnapshot }
  | { status: "already_refunded"; payment: CompletedRefundSnapshot }
  | { status: "pending"; payment: CompletedRefundSnapshot }
  | { status: "in_progress"; payment: RefundSnapshot }
  | {
      status: "not_refundable";
      reason: "payment_not_found" | "not_required";
    }
  | {
      status: "failed";
      reason: RefundFailureReason;
      message?: string;
      payment: RefundSnapshot;
    };

export type RefundSweepOptions = RefundOptions & {
  limit?: number;
};

export type RefundSweepSummary = {
  attempted: number;
  refunded: number;
  pending: number;
  inProgress: number;
  failed: number;
  outcomes: RefundOutcome[];
};

type RefundClaimDecision =
  | {
      kind: "claimed";
      row: PaymentRow;
      providerPaymentId: string;
      provider: PaymentProvider;
    }
  | { kind: "outcome"; outcome: RefundOutcome };

function snapshotOf(
  row: PaymentRow,
  providerPaymentId: string,
): RefundSnapshot {
  return {
    paymentId: row.id,
    bookingId: row.bookingId,
    provider: row.provider,
    providerPaymentId,
    providerRefundId: row.providerRefundId,
    amount: row.amount,
    currency: row.currency,
    attempt: row.refundAttempt,
  };
}

function completedSnapshotOf(
  row: PaymentRow,
  providerPaymentId: string,
  providerRefundId: string,
): CompletedRefundSnapshot {
  return {
    ...snapshotOf(row, providerPaymentId),
    providerRefundId,
  };
}

function outcomeForUnclaimedRow(row: PaymentRow | undefined): RefundOutcome {
  if (row === undefined) {
    return { status: "not_refundable", reason: "payment_not_found" };
  }

  if (
    row.status === "refunded" &&
    row.providerPaymentId !== null &&
    row.providerRefundId !== null
  ) {
    return {
      status: "already_refunded",
      payment: completedSnapshotOf(
        row,
        row.providerPaymentId,
        row.providerRefundId,
      ),
    };
  }

  if (
    row.status === "captured" &&
    row.refundRequired &&
    row.providerPaymentId !== null
  ) {
    return {
      status: "in_progress",
      payment: snapshotOf(row, row.providerPaymentId),
    };
  }

  return { status: "not_refundable", reason: "not_required" };
}

export async function refundPayment(
  paymentId: string,
  options: RefundOptions = {},
): Promise<RefundOutcome> {
  const now = options.now ?? new Date();
  const staleBefore = new Date(
    now.getTime() - REFUND_CLAIM_LEASE_SECONDS * 1_000,
  );

  const decision = await getDb().transaction(
    async (executor): Promise<RefundClaimDecision> => {
      const claimed = await claimPaymentForRefund(
        paymentId,
        now,
        staleBefore,
        executor,
      );

      if (claimed === undefined) {
        const current = await findPaymentById(paymentId, executor);

        return { kind: "outcome", outcome: outcomeForUnclaimedRow(current) };
      }

      if (claimed.providerPaymentId === null) {
        throw new Error(
          `Claimed a captured payment with no provider payment reference: ${claimed.id}`,
        );
      }

      const selection = providerForName(claimed.provider, options.transport);

      if (!selection.ok) {
        const released =
          (await releaseRefundClaim(claimed.id, false, now, executor)) ??
          claimed;

        return {
          kind: "outcome",
          outcome: {
            status: "failed",
            reason: selection.failure.reason,
            message: selection.failure.message,
            payment: snapshotOf(released, claimed.providerPaymentId),
          },
        };
      }

      return {
        kind: "claimed",
        row: claimed,
        providerPaymentId: claimed.providerPaymentId,
        provider: selection.provider,
      };
    },
  );

  if (decision.kind === "outcome") {
    return decision.outcome;
  }

  // Call the provider outside the transaction so no database connection or row lock is held across HTTP.
  const idempotencyKey = `${decision.row.id}:${decision.row.refundAttempt}`;
  const result = await decision.provider.createRefund({
    bookingId: decision.row.bookingId,
    providerPaymentId: decision.providerPaymentId,
    amount: decision.row.amount,
    currency: decision.row.currency,
    idempotencyKey,
  });

  const finishedAt = options.now ?? new Date();

  if (result.ok) {
    const providerRefundId = result.refund.providerRefundId;

    if (result.refund.status === "settled") {
      return getDb().transaction(async (executor): Promise<RefundOutcome> => {
        const settled = await settleClaimedRefund(
          decision.row.id,
          providerRefundId,
          finishedAt,
          executor,
        );

        if (settled !== undefined) {
          return {
            status: "refunded",
            payment: completedSnapshotOf(
              settled,
              decision.providerPaymentId,
              providerRefundId,
            ),
          };
        }

        const current = await findPaymentById(decision.row.id, executor);

        return outcomeForUnclaimedRow(current);
      });
    }

    return getDb().transaction(async (executor): Promise<RefundOutcome> => {
      const pending = await recordPendingRefund(
        decision.row.id,
        providerRefundId,
        finishedAt,
        executor,
      );

      if (pending !== undefined) {
        return {
          status: "pending",
          payment: completedSnapshotOf(
            pending,
            decision.providerPaymentId,
            providerRefundId,
          ),
        };
      }

      const current = await findPaymentById(decision.row.id, executor);

      return outcomeForUnclaimedRow(current);
    });
  }

  // Increment attempt only on explicit provider refusal; preserve on timeout/5xx/duplicate for safe replay.
  const failure = result.failure;
  const incrementAttempt = failure.reason === "refused";

  return getDb().transaction(async (executor): Promise<RefundOutcome> => {
    const released = await releaseRefundClaim(
      decision.row.id,
      incrementAttempt,
      finishedAt,
      executor,
    );

    if (released === undefined) {
      const current = await findPaymentById(decision.row.id, executor);

      return outcomeForUnclaimedRow(current);
    }

    return {
      status: "failed",
      reason: failure.reason,
      ...(failure.message === undefined ? {} : { message: failure.message }),
      payment: snapshotOf(released, decision.providerPaymentId),
    };
  });
}

export async function refundPaymentForOrder(
  provider: ProviderName,
  providerOrderId: string,
  options: RefundOptions = {},
): Promise<RefundOutcome> {
  const row = await findPaymentByOrder(provider, providerOrderId);

  if (row === undefined) {
    return { status: "not_refundable", reason: "payment_not_found" };
  }

  return refundPayment(row.id, options);
}

export async function sweepRequiredRefunds(
  options: RefundSweepOptions = {},
): Promise<RefundSweepSummary> {
  const now = options.now ?? new Date();
  const staleBefore = new Date(
    now.getTime() - REFUND_CLAIM_LEASE_SECONDS * 1_000,
  );
  const rawLimit = options.limit ?? REFUND_SWEEP_BATCH_LIMIT;
  const limit =
    Number.isInteger(rawLimit) && rawLimit > 0
      ? Math.min(rawLimit, REFUND_SWEEP_BATCH_LIMIT)
      : REFUND_SWEEP_BATCH_LIMIT;

  const candidateIds = await getDb().transaction((executor) =>
    listClaimableRefundIds(staleBefore, limit, executor),
  );

  const summary: RefundSweepSummary = {
    attempted: candidateIds.length,
    refunded: 0,
    pending: 0,
    inProgress: 0,
    failed: 0,
    outcomes: [],
  };

  for (const paymentId of candidateIds) {
    const outcome = await refundPayment(paymentId, options);

    summary.outcomes.push(outcome);

    if (
      outcome.status === "refunded" ||
      outcome.status === "already_refunded"
    ) {
      summary.refunded += 1;
    } else if (outcome.status === "pending") {
      summary.pending += 1;
    } else if (outcome.status === "in_progress") {
      summary.inProgress += 1;
    } else if (outcome.status === "failed") {
      summary.failed += 1;
    }
  }

  return summary;
}
