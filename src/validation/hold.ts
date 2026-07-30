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
