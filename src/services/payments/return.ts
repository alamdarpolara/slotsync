import { getPaymentReturnRow } from "@/db/queries/payment-return";

export type PaymentReturnState =
  "confirmed" | "confirming" | "refunded" | "refund_required" | "unpaid";

export type PaymentReturn = {
  state: PaymentReturnState;
};

// The return address is not evidence. Only the committed booking and payment rows decide what this
// page says; query parameters and provider callback fields are deliberately not inputs.
export async function readPaymentReturn(
  bookingId: string,
): Promise<PaymentReturn | undefined> {
  const row = await getPaymentReturnRow(bookingId);

  if (!row) return undefined;

  if (row.paymentStatus === "refunded") {
    return { state: "refunded" };
  }

  if (row.refundRequired === true) {
    return { state: "refund_required" };
  }

  if (row.bookingStatus === "confirmed" && row.paymentStatus === "captured") {
    return { state: "confirmed" };
  }

  // A claim can exist before a webhook arrives, and a captured payment can be in the short interval
  // before a delivery is processed. Neither is a confirmed booking until the database says so.
  if (row.paymentStatus === "created" || row.paymentStatus === "captured") {
    return { state: "confirming" };
  }

  return { state: "unpaid" };
}
