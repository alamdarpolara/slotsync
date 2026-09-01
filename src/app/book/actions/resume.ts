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
