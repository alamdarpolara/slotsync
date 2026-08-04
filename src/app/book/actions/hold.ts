"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { bookHref, holdHref, type BookNotice } from "@/lib/links";
import { logger } from "@/lib/logger";
import { rateLimitKeyFor, takeRequest } from "@/proxy";
import { holdSlot, type HoldRefusal, type HoldResult } from "@/services/hold";
import { SlotGridError } from "@/services/slots";
import { describeIssues, holdRequestSchema, parseWith } from "@/validation";

// A service whose stored row cannot produce a grid. Not a HoldRefusal, because the hold never ran:
// readSlots throws on such a row rather than answering, and the picker names the service instead of
// linking to it, so the only way to reach this is a form built by hand against a service the page
// would not offer.
type Outcome = HoldResult | { status: "degraded" };

// Public, and deliberately so: nobody signs in to hold a time, which is why the only thing this action
// trusts is the schema below and the only thing it decides is where the visitor goes next. It reaches
// the database through the hold and never directly — the lint rule on this folder says the same thing,
// so an action that grew a query would not build.
//
// Every path ends in a redirect rather than a return value, because the caller is a plain HTML form:
// with JavaScript off a returned object would go nowhere, and a visitor who chose a time would see the
// same page with nothing said about it.
export async function hold(input: FormData): Promise<void> {
  // Counted before anything is parsed, because what is being limited is the request rather than what
  // the request asks for: a body that takes a second to read has already cost what the limiter exists
  // to budget. It needs the headers and nothing else, so it can run first — and notably it does not
  // need the hold token, which is in the body and is the reason the bucket is keyed on an address
  // rather than on a token.
  //
  // Answered with the picker's own refusal channel, since that is the page this action's every other
  // path ends on. The sentence is the limiter's own and shares nothing with the six about times, which
  // is the point of a seventh name: nothing was wrong with the time they asked for.
  const limited = await takeRequest(
    rateLimitKeyFor(await headers(), "hold"),
    Date.now(),
  );

  if (limited.status === "limited") {
    logger.warn("rate_limit.refused", {
      routeClass: "hold",
      retryAfterMs: limited.retryAfterMs,
      message: `Held back a hold request for ${limited.retryAfterMs}ms more of its window.`,
    });

    redirect(bookHref({ notice: "too_many_attempts" }));
  }

  const parsed = parseWith(holdRequestSchema, {
    serviceId: input.get("serviceId"),
    startsAt: input.get("startsAt"),
    holdToken: input.get("holdToken"),
    date: input.get("date"),
  });

  // Nothing in the form can be trusted, so there is no day to send the visitor back to and no reason to
  // name: the picker is the honest answer. Reported because a form this page rendered cannot fail this
  // check, so one that does was built by hand.
  if (!parsed.ok) {
    logger.warn("hold.invalid_request", {
      message: `Refused a hold request that is not one this page could have sent: ${describeIssues(parsed.issues)}`,
    });

    redirect(bookHref({}));
  }

  const { serviceId, holdToken, date } = parsed.data;

  // Where a refusal sends the visitor: back to the day they were looking at, with the reason in the
  // link, so the sentence survives a reload and a shared link says the same thing it said first.
  //
  // Annotated on the variable rather than on the arrow's return type, which is what TypeScript asks
  // for before it treats a call as the end of a branch — and the branches below depend on that, since
  // each one ends here rather than in a return.
  const backTo: (notice: BookNotice) => never = (notice) =>
    redirect(bookHref({ service: serviceId, date, notice }));

  // An instant rather than the text the form carried: the schema said the text is an ISO instant, and
  // the hold compares it against the instants the grid produced.
  const startsAt = new Date(parsed.data.startsAt);

  let outcome: Outcome;

