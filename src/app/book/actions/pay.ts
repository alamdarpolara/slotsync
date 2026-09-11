"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import { env } from "@/config/env";
import { bookHref, holdHref, type PayNotice } from "@/lib/links";
import { logger } from "@/lib/logger";
import {
  clearPaySubmission,
  writePaySubmission,
  type PaySubmission,
} from "@/lib/pay-submission";
import { rateLimitKeyFor, takeRequest } from "@/proxy";
import { readBusinessContext } from "@/services/business";
import { placeOrder, type OrderRefusal } from "@/services/payments/orders";
import {
  describeIssues,
  holdIdSchema,
  parseWith,
  payRequestSchema,
  type ValidationIssue,
} from "@/validation";

// The two fields the page fills in itself, from the hold it rendered, rather than the customer typing
// into them. A refusal of one of those is not something anybody can correct on the pay step.
const FILLED_IN_FIELDS = ["serviceId", "date"];

// The three a customer types into, and therefore the only three a refusal can be attached to.
const TYPED_FIELDS = ["customerName", "customerEmail", "customerPhone"];

// Public, and deliberately so: nobody signs in to pay for a time they are holding, which is why the
// only things this action trusts are the schema below and the row the service reads. It reaches the
// database through the service and never directly — the lint rule on this folder says the same thing,
// so an action that grew a query would not build.
//
// Every path ends in a redirect rather than a return value, because the caller is a plain HTML form:
// with JavaScript off a returned object would go nowhere, and a customer who handed over their name,
// address and number would see the same page with nothing said about any of it.
export async function pay(input: FormData): Promise<void> {
  const jar = await cookies();

  // The identifier is checked on its own before anything else, because two things are named with it:
  // the address the customer is sent back to, and the cookie their typed values are carried in. Both
  // are better built from an identifier that passed a schema than from a string a form happened to
  // carry, and a refusal of this one has no hold page to go back to.
  const holdParsed = parseWith(holdIdSchema, input.get("holdId"));

  if (!holdParsed.ok) {
    logger.warn("pay.invalid_request", {
      message: `Refused a payment request that is not one this page could have sent: ${describeIssues(holdParsed.issues)}`,
    });

    redirect(bookHref({}));
  }

  const holdId = holdParsed.data;

  // Cleared before this request decides anything, so whatever it decides leaves at most one refusal in
  // the jar — this one. A page cannot clear it after reading, because cookies are mutable only inside
  // an action, so this is the only place a stale one can be removed; a customer who never submits again
  // is covered by the expiry instead.
  clearPaySubmission(jar, holdId);

  // Counted after the identifier is read and the stale refusal is cleared, and before anything is
  // decided, so a held-back request leaves the jar exactly as this action's every other path leaves it
  // and costs no read of the settings row. What is being limited is the request rather than what the
  // request asks for, and it needs the headers and nothing else — notably not the hold token, which is
  // in the body and is the reason the bucket is keyed on an address rather than on a token.
  //
  // Answered in a third channel rather than as a seventh `pay` word: `PAY_NOTICES` is the provider's six
  // order-failure reasons verbatim and a case asserts the two lists agree, so a limiter's refusal has no
  // business inside it. It is a booking refusal in the copy table, which is where the other sentences
  // that are not about a payment outcome live, and the hold page renders it in the same panel.
  const limited = await takeRequest(
    rateLimitKeyFor(await headers(), "order"),
    Date.now(),
  );

  if (limited.status === "limited") {
    logger.warn("rate_limit.refused", {
      routeClass: "order",
      holdId,
      retryAfterMs: limited.retryAfterMs,
      message: `Held back a payment request for hold ${holdId} for ${limited.retryAfterMs}ms more of its window.`,
    });

    redirect(holdHref(holdId, { limited: true }));
  }

  // The timezone is stored data rather than something a form can be asked for, and a bare national
  // number means nothing without it, so the settings row is read before the details can be parsed. A
  // business with no settings row cannot take a payment at all, and the picker says that better than any
  // notice on a hold page would.
  const business = await readBusinessContext();

  if (!business.ok) {
    logger.warn("pay.business_unconfigured", {
      holdId,
      message: `A payment was refused because the business cannot take one: ${describeIssues(business.issues)}`,
    });

    redirect(bookHref({}));
  }

  const parsed = parseWith(payRequestSchema(business.settings.timezone), {
    holdId,
    serviceId: input.get("serviceId"),
    date: input.get("date"),
    customerName: input.get("customerName"),
    customerEmail: input.get("customerEmail"),
    customerPhone: input.get("customerPhone"),
  });

  // Where a refusal of the customer's own typing sends them: back to the pay step on the same hold, with
  // what they typed and the sentence for each field carried in a cookie rather than in the link. An
  // address holding three contact details would be an address in a history, a referrer and a log.
  //
  // Annotated on the variable rather than on the arrow's return type, which is what TypeScript asks for
  // before it treats a call as the end of a branch — and the branches below depend on that, since each
  // one ends here rather than in a return.
  const backToPayStep: (issues: readonly ValidationIssue[]) => never = (
    issues,
  ) => {
    writePaySubmission(jar, {
      holdId,
      submission: asTyped(input, issues),
      secure: env.NODE_ENV === "production",
    });

    redirect(holdHref(holdId));
  };

  if (!parsed.ok) {
    // Two different refusals arrive in the same shape and only one of them has a page to go back to. A
    // form whose own hidden fields are wrong was not rendered by that page, so it is reported the way a
    // hold request that is not one is reported, and answered with the picker.
    if (parsed.issues.some((issue) => FILLED_IN_FIELDS.includes(issue.path))) {
      logger.warn("pay.invalid_request", {
        holdId,
        message: `Refused a payment request that is not one this page could have sent: ${describeIssues(parsed.issues)}`,
      });

      redirect(bookHref({}));
    }

    logger.warn("pay.invalid_customer_details", {
      holdId,
      message: `Refused the details on a payment for hold ${holdId}: ${describeIssues(parsed.issues)}`,
    });

    backToPayStep(parsed.issues);
  }

  const { customerName, customerEmail, customerPhone } = parsed.data;

  // No try and catch around this, unlike the hold action. Every way a provider can fail to make an order
  // arrives as a typed refusal — a timeout, a 4xx, a 5xx, a body that was not what it claimed, a
  // reference already seen, a credential that is not in the environment — so an unreachable provider is
  // a sentence below and never a 500. What is left to throw is a fault in this server or its database,
  // and a fault belongs to the route's error boundary rather than being flattened into a refusal.
  const outcome = await placeOrder({
    holdId,
    customerName,
    customerEmail,
    customerPhone,
  });

  if (outcome.status === "ordered") {
    // Used here and nowhere else: never stored, never linked, never rendered into an anchor. A provider
    // that serves its own checkout page hands over an address that is consumed by the first thing that
    // opens it, so a page that redirected to a remembered one would break the moment an email prefetcher
    // got there first.
    if (outcome.order.redirectUrl !== null) {
      redirect(outcome.order.redirectUrl);
    }

    // A provider whose checkout opens over this page hands over no address, so the customer goes back to
    // the hold and the pay control renders from the row the order was written into.
    redirect(holdHref(holdId));
  }

  if (outcome.status === "already_ordered") {
    // Another request already made this order — a second click, or the winner of two submitted at once —
    // and this action is not the one holding an address to pay at. Nothing is made a second time to get
    // one: the hold page reads the row both requests agree on and says what the row says.
    redirect(holdHref(holdId));
  }

  if (outcome.status === "invalid") {
    // The service parsed the same three details again inside its own transaction, against the settings
    // row the claim was written with. That parse is the one that decides, so when the two disagree — an
    // owner changed the timezone between the reads — the customer is told about the second one. The
    // field to change is the same field either way.
    logger.warn("pay.invalid_customer_details", {
      holdId,
      message: `Refused the details on a payment for hold ${holdId}: ${describeIssues(outcome.issues)}`,
    });

    backToPayStep(outcome.issues);
  }

  // The reason travels as a word out of a fixed vocabulary; the provider's own sentence, when it gave
  // one, travels no further than the log. It describes the request and never the customer, which is why
  // the provider modules are allowed to pass it up at all, but it is written in a provider's words for
  // an engineer — the customer reads the sentence the hold page has for the reason.
  logger.warn("pay.order_refused", {
    holdId,
    reason: outcome.reason,
    message:
      `A payment for hold ${holdId} was refused: ${outcome.reason}` +
      (outcome.message === undefined ? "" : ` (${outcome.message})`),
  });

  const notice = noticeFor(outcome.reason);

  redirect(
    notice === null ? holdHref(holdId) : holdHref(holdId, { pay: notice }),
  );
}

// Six of the nine refusals have a word in the link and three do not. The three that do not are about the
// hold rather than the payment — it is not there, it has ended, or its service has no price to show —
// and the hold page reads the hold, so each is already a state that page renders from the row. Putting
// one in the link as well would give a single fact two sources, and the reloaded page would trust the
// one that cannot notice the hold coming back.
function noticeFor(reason: OrderRefusal): PayNotice | null {
  if (
    reason === "hold_not_found" ||
    reason === "hold_ended" ||
    reason === "price_unavailable"
  ) {
    return null;
  }

  return reason;
}

// What the customer typed, with the refusals narrowed to the fields a control exists for. The narrowing
// drops nothing here: a wrong hidden field went to the picker above, and an identifier that did not
// parse never got this far, so what is left is the three fields this form asks for.
function asTyped(
  input: FormData,
  issues: readonly ValidationIssue[],
): PaySubmission {
  return {
    customerName: textOf(input.get("customerName")),
    customerEmail: textOf(input.get("customerEmail")),
    customerPhone: textOf(input.get("customerPhone")),
    issues: issues
      .filter((issue) => TYPED_FIELDS.includes(issue.path))
      .map((issue) => ({ field: issue.path, message: issue.message })),
  };
}

// A form field is text or a file, and this form has no files.
function textOf(value: FormDataEntryValue | null): string {
  return typeof value === "string" ? value : "";
}
