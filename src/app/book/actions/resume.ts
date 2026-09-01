"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { bookHref, holdHref, type PayNotice } from "@/lib/links";
import { logger } from "@/lib/logger";
import { rateLimitKeyFor, takeRequest } from "@/proxy";
import {
  resumeOrderRedirect,
  type OrderRefusal,
} from "@/services/payments/orders";
import { readHoldId } from "@/validation/hold";

function payNoticeOf(reason: OrderRefusal): PayNotice | null {
  switch (reason) {
    case "hold_not_found":
    case "hold_ended":
    case "price_unavailable":
      return null;

    case "timeout":
    case "refused":
    case "unavailable":
    case "malformed":
    case "duplicate":
    case "not_configured":
      return reason;
  }
}

export async function resumePayment(formData: FormData): Promise<void> {
  const id = readHoldId(formData.get("holdId"));

  if (id.status !== "usable") {
    logger.warn("pay.resume_invalid_hold_id");
    redirect(bookHref({}));
  }

  const verdict = await takeRequest(
    rateLimitKeyFor(await headers(), "order"),
    Date.now(),
  );

  if (verdict.status === "limited") {
    logger.warn("pay.resume_rate_limited", {
      holdId: id.id,
      retryAfterMs: verdict.retryAfterMs,
    });
    redirect(holdHref(id.id, { limited: true }));
  }

  const outcome = await resumeOrderRedirect(id.id);

  if (outcome.status === "redirect") {
    redirect(outcome.redirectUrl);
  }

  if (outcome.status === "no_redirect") {
    redirect(holdHref(id.id));
  }

  const notice = payNoticeOf(outcome.reason);

  if (notice === null) {
    redirect(holdHref(id.id));
  }

  logger.warn("pay.resume_refused", {
    holdId: id.id,
    reason: notice,
  });

  redirect(holdHref(id.id, { pay: notice }));
}
