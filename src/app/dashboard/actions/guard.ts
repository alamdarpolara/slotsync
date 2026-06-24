import { headers } from "next/headers";

import { logger } from "@/lib/logger";
import {
  OWNER_RATE_LIMIT_MAX_REQUESTS,
  rateLimitKeyFor,
  takeRequest,
} from "@/proxy";
import { NotOwnerError, requireOwner } from "@/services/owner";

import { denied, limited, type ActionOutcome } from "./outcome";

// A signed-out caller is redirected by auth.protect() inside requireOwner, and that redirect is a
// thrown control-flow error, so anything that is not the not-owner case has to keep propagating.
export async function asOwner<T>(
  intent: () => Promise<ActionOutcome<T>>,
): Promise<ActionOutcome<T>> {
  try {
    await requireOwner();
  } catch (error) {
    if (error instanceof NotOwnerError) {
      return denied();
    }

    throw error;
  }

  // Checked only after requireOwner succeeds so signed-out and stranger probes cannot spend or
  // observe the owner's rate-limit budget.
  const verdict = await takeRequest(
    rateLimitKeyFor(await headers(), "owner"),
    Date.now(),
    OWNER_RATE_LIMIT_MAX_REQUESTS,
  );

  if (verdict.status === "limited") {
    logger.warn("rate_limit.refused", {
      routeClass: "owner",
      retryAfterMs: verdict.retryAfterMs,
      message: `Held back an owner action request for ${verdict.retryAfterMs}ms more of its window.`,
    });

    return limited(verdict.retryAfterMs);
  }

  return intent();
}
