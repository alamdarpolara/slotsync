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

