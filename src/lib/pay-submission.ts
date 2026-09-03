// One refused pay submission, carried from the action that refused it to the page that re-renders it.
//
// Why a cookie and not the link. The hold page has to come back with two things: which field was
// refused and why, and what the customer had typed in it. The first is a word out of a fixed
// vocabulary and travels fine in a query parameter. The second is a name, an email address and a phone
// number, and a URL is the one place in a browser that other software reads: it goes into the history,
// into a shared or bookmarked link, into a referrer header, and into every access log between the
// customer and this server. So the typed values take the only channel that belongs to the customer — a
// cookie in their own jar, httpOnly so no script on the page can read it out, scoped to the one hold's
// path so it is sent with no other request, and expired within five minutes.
//
// Written by an action and read by a page, and never the other way round. That is not a preference:
// `cookies()` is mutable only while the request phase is "action", so a page that cleared the cookie
// after reading it would throw. The consequence is that reading cannot consume it — the next action
// clears it at the top, before it knows what it is going to decide — and the expiry covers a customer
// who never submits again.

import { holdPath } from "./links";
import { logger } from "./logger";

// One field's refusal. `field` is the input's name attribute, which is also the path the schema gave
// the issue, so the page needs no mapping to find the control the sentence belongs to. `message` is the
// sentence the schema wrote: it describes the requirement and never the value, which is what makes it
// safe to render beside the field and safe to have travelled at all.
export type PayIssue = {
  field: string;
  message: string;
};

// What was typed, and what was wrong with it.
//
// The three values are the raw strings off the form and not the parsed ones, deliberately. Parsing
// trims, lowercases an address and turns a bare national number into +91 followed by ten digits, and a
// field that answered a customer's typing with a value they never wrote would read as though the form
// had made up its own. A refusal means the parse produced no value in any case, so the typed one is the
// only one there is.
export type PaySubmission = {
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  issues: PayIssue[];
};

// Prefixed with the hold the refusal belongs to, so two tabs sitting on two holds cannot overwrite each
// other's. Separated by a full stop rather than a colon because a colon is not a legal character in a
// cookie name.
export const PAY_SUBMISSION_COOKIE = "pay-submission";

// Five minutes. Long enough to survive the redirect and the render after it with room for a slow
// connection; short enough that a customer who gives up is not carrying their own contact details
// around for the rest of the session. The hold they were paying for lives ten.
export const PAY_SUBMISSION_MAX_AGE_SECONDS = 300;

// The schemas bound a value they accept — a name is a hundred characters at most — but not one they
// refuse, and a refused value is exactly what gets stored here. A megabyte pasted into a field would
// otherwise make a cookie the browser silently drops, and the customer would get an empty form with no
// message on it: the message is the part they need, so it is the values that get shortened.
export const PAY_SUBMISSION_VALUE_LIMIT = 200;

// What this module needs of a cookie jar, spelled structurally rather than imported. `src/lib` is a
// foundation layer and imports nothing else in `src/`, so a framework type here would mean a codec that
// cannot be exercised without a request in front of it.
//
// Two types rather than one, because the framework hands both sides the same object: its read-only type
// still carries `set` and `delete`, which throw when called outside an action. A page given the reader
// below cannot write at all, so the compiler says what the runtime would otherwise only report.
export type CookieReader = {
  get(name: string): { value?: unknown } | undefined;
};

export type CookieJar = CookieReader & {
  set(cookie: {
    name: string;
    value: string;
    path: string;
    maxAge: number;
    httpOnly: boolean;
    sameSite: "strict";
    secure: boolean;
  }): void;
  delete(cookie: { name: string; path: string }): void;
};

export function paySubmissionCookieName(holdId: string): string {
  return `${PAY_SUBMISSION_COOKIE}.${holdId}`;
}

// The three values with a hard ceiling on each, and the issues as they came.
//
// JSON and nothing else on top of it. The framework percent-encodes a cookie value on the way out and
// decodes it on the way in, and that round trip was measured lossless for a quote, a semicolon, a
// comma, a space, a percent sign on its own and a name in Devanagari — so encoding again here would
// only make the value in a customer's jar twice-escaped and unreadable to anybody inspecting it, which
// for a cookie holding contact details is exactly who has to be able to read it. Decoding it here would
// be worse than redundant: it would turn a percent sign a customer really typed into something they
// did not.
export function encodePaySubmission(submission: PaySubmission): string {
  const { customerName, customerEmail, customerPhone, issues } = submission;

  return JSON.stringify({
    customerName: limit(customerName),
    customerEmail: limit(customerEmail),
    customerPhone: limit(customerPhone),
    issues,
  });
}

// Hand-written rather than a schema, because `src/lib` sits below `src/validation` and may not import
// one. It answers null for anything that is not exactly this shape — a cookie truncated in transit, one
// written by an older build, one edited by hand — and it rebuilds the object field by field, so a key
// nobody wrote here cannot ride along into a page.
export function decodePaySubmission(raw: string): PaySubmission | null {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (typeof parsed !== "object" || parsed === null) {
    return null;
  }

  const body = parsed as Record<string, unknown>;
  const { customerName, customerEmail, customerPhone } = body;

  if (
    typeof customerName !== "string" ||
    typeof customerEmail !== "string" ||
    typeof customerPhone !== "string"
  ) {
    return null;
  }

  if (!Array.isArray(body.issues)) {
    return null;
  }

  const issues: PayIssue[] = [];

  for (const entry of body.issues) {
    if (typeof entry !== "object" || entry === null) {
      return null;
    }

    const { field, message } = entry as Record<string, unknown>;

    if (typeof field !== "string" || typeof message !== "string") {
      return null;
    }

    issues.push({ field, message });
  }

  return { customerName, customerEmail, customerPhone, issues };
}

// The write, with the cookie's four protections on it. `secure` is handed in by the caller because
// `src/lib` may not read `src/config`, and because a cookie marked secure over plain http in
// development is a cookie that never arrives — which would look like a form that forgot what was typed
// rather than like a flag that was wrong.
export function writePaySubmission(
  jar: CookieJar,
  options: { holdId: string; submission: PaySubmission; secure: boolean },
): void {
  const { holdId, submission, secure } = options;

  jar.set({
    name: paySubmissionCookieName(holdId),
    value: encodePaySubmission(submission),
    path: holdPath(holdId),
    maxAge: PAY_SUBMISSION_MAX_AGE_SECONDS,
    httpOnly: true,
    sameSite: "strict",
    secure,
  });
}

// Deleted with the path it was set on. A deletion naming only the cookie goes out with the request's own
// path, and a browser matches a cookie on name and path together, so the cookie would survive the very
// call that was meant to remove it.
export function clearPaySubmission(jar: CookieJar, holdId: string): void {
  jar.delete({
    name: paySubmissionCookieName(holdId),
    path: holdPath(holdId),
  });
}

// The read, which is all a page is allowed to do.
export function readPaySubmission(
  jar: CookieReader,
  holdId: string,
): PaySubmission | null {
  const cookie = jar.get(paySubmissionCookieName(holdId));
  const raw = cookie?.value;

  if (typeof raw !== "string" || raw === "") {
    return null;
  }

  const submission = decodePaySubmission(raw);

  if (submission === null) {
    // Reported and dropped rather than thrown: a cookie this server cannot read is a stale one, and a
    // customer whose form comes back empty is only slightly worse off than one whose form comes back
    // filled in, while a customer whose page does not render is much worse off than either.
    logger.warn("pay_submission.unreadable_cookie", {
      holdId,
      message: `Ignored a pay submission for hold ${holdId} that could not be read.`,
    });
  }

  return submission;
}

function limit(value: string): string {
  return value.length > PAY_SUBMISSION_VALUE_LIMIT
    ? value.slice(0, PAY_SUBMISSION_VALUE_LIMIT)
    : value;
}
