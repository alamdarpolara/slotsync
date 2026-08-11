"use server";

import { redirect } from "next/navigation";

import { bookHref, holdHref } from "@/lib/links";
import { logger } from "@/lib/logger";
import { releaseHold } from "@/services/hold";
import { describeIssues, parseWith, releaseRequestSchema } from "@/validation";

// Public for the same reason the hold is: nobody signs in to let go of a time they were holding, and
// the identifier in the form is the only thing standing between a visitor and somebody else's hold. It
// reaches the database through the service and never directly, which the lint rule on this folder
// enforces, and it ends every path in a redirect because the caller is a plain HTML form — with
// JavaScript off a returned value would go nowhere and the visitor would see the same page with nothing
// said about it.
export async function release(input: FormData): Promise<void> {
  const parsed = parseWith(releaseRequestSchema, {
    holdId: input.get("holdId"),
    serviceId: input.get("serviceId"),
    date: input.get("date"),
  });

  // Nothing in the form can be trusted, so there is no day to send the visitor back to: the picker is
  // the honest answer. Reported because a form this page rendered cannot fail this check, so one that
  // does was built by hand.
  if (!parsed.ok) {
    logger.warn("release.invalid_request", {
      message: `Refused a release request that is not one this page could have sent: ${describeIssues(parsed.issues)}`,
    });

    redirect(bookHref({}));
  }

  const { holdId, serviceId, date } = parsed.data;

  const outcome = await releaseHold({ holdId });

  if (outcome.status === "released") {
    // Back to the day the hold was on, which is where the freed time now shows. The redirect is not the
    // proof that anything was freed — the next read of that day offering the time is — but it is where
    // a visitor who let go of a time would look for it.
    redirect(bookHref({ service: serviceId, date }));
  }

  // Not released, and the reason is the row's rather than the visitor's: the hold had already ended, or
  // the identifier names no hold at all. Both are answered by the page that describes the hold, because
  // that is the only place with a sentence for them — the day would show a free time and leave the
  // visitor guessing whether their click did anything, and a notice in the day's own vocabulary would
  // have to invent a seventh reason for a thing that is not a refusal to hold. An identifier nobody
  // held arrives at the route's not-found boundary, which is the same answer the page gives it.
  redirect(holdHref(holdId));
}
