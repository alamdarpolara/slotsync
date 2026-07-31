import * as z from "zod";

import { LIMITED_VALUE, PAY_NOTICES } from "@/lib/links";

import { localDateSchema } from "./availability";
import { customerDetailsSchema } from "./customer";
import { parseWith, type ValidationIssue } from "./result";
import { serviceIdSchema } from "./services";

// What a slot's form posts. Every field is text because a form field is text, and every field is
// checked before anything is read: a public form is the one input this feature takes from a stranger
// with no account behind it, so a value that is not one of these is hostile input and is answered
// rather than passed down.
export const holdRequestSchema = z.object({
  serviceId: serviceIdSchema,
  // The instant the grid produced, carried back as the ISO text the form was rendered with. Checked as
  // a shape only: whether it is still on offer is the hold's decision, made against a fresh read.
  startsAt: z.iso.datetime({
    error: "Must be an instant, YYYY-MM-DDTHH:MM:SS.sssZ",
  }),
  // Issued per rendered form, so a double click replays one token and two visitors never share one.
  holdToken: z.uuid({
    error: "Must be the token this form was rendered with",
  }),
  // Not part of the hold: the day the visitor was looking at, so a refusal sends them back to that day
  // rather than to today. Checked like any other date, because it goes straight back into a link.
  date: localDateSchema,
});

export type HoldRequestInput = z.infer<typeof holdRequestSchema>;

// The identifier a hold address carries. Checked here rather than left to the query, because
// bookings.id is a uuid column: an id that is not one would reach PostgreSQL as text and come back as
// a cast failure, which is a fault rather than an answer. A value this schema refuses matches no row
// and cannot, so the page answers it the way it answers an identifier nobody ever held — with the
// route's own not-found, and without spending a statement to discover that.
export const holdIdSchema = z.uuid({
  error: "Must be the identifier of an existing hold",
});

export type HoldIdInput = z.infer<typeof holdIdSchema>;

// What the address in a hold link came to. Shaped like readBookQuery rather than thrown, because a
// public address arrives from anywhere — typed by hand, truncated in a message, invented — and every
// way it can be wrong is hostile input to be answered rather than a fault to be raised.
export type HoldIdRead =
  | { status: "usable"; id: string }
  | { status: "hostile_input"; issues: ValidationIssue[] };

// What the form on a hold page posts when the visitor lets the hold go. The identifier is the release;
// the service and the date are not part of it at all, and are here for the same reason `date` is in
// holdRequestSchema — the action redirects, and a redirect needs the day the visitor was looking at.
// Both come from the row the page rendered, so a form that carries anything else was built by hand and
// is refused like any other input this page could not have sent.
export const releaseRequestSchema = z.object({
  holdId: holdIdSchema,
  serviceId: serviceIdSchema,
  date: localDateSchema,
});

export type ReleaseRequestInput = z.infer<typeof releaseRequestSchema>;

export function readHoldId(input: unknown): HoldIdRead {
  const parsed = parseWith(holdIdSchema, input);

  return parsed.ok
    ? { status: "usable", id: parsed.data }
    : { status: "hostile_input", issues: parsed.issues };
}

// What the pay step posts: the hold it pays for, the day the visitor was looking at so a refusal sends
// them back to it, and the three customer details `bookings_confirmed_has_customer` will require the
// moment a webhook confirms the row. Shaped like the two above rather than thrown, for the same reason
// — a public form arrives from anywhere.
//
// A factory, because the phone half cannot be decided without the business's timezone: a bare national
// number means nothing on its own, and the timezone is stored data rather than something a form can be
// asked for. The caller reads the settings row it already has to read and passes the zone in, which is
// also why the details are written at order creation and not at confirmation — a payment can arrive
// long after the request that created it, and the region a bare number was read in should be the one
// the customer was shown, not the one the business happens to be in a week later.
export function payRequestSchema(timezone: string) {
  return customerDetailsSchema(timezone).extend({
    holdId: holdIdSchema,
    serviceId: serviceIdSchema,
    date: localDateSchema,
  });
}
