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
