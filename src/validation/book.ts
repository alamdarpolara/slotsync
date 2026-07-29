import * as z from "zod";

import { BOOK_NOTICES } from "@/lib/links";

import { localDateSchema } from "./availability";
import { parseWith, type ValidationIssue } from "./result";
import { serviceIdSchema } from "./services";

// Absent means the picker, or today where the business is. Present but empty is a link someone
// built wrong, and reading it as absent would hide that.
// One of the six, or nothing. A value outside them is not a typo to be guessed at: it is a parameter
// this page cannot read, and answering it the way every other unreadable parameter is answered keeps
// one rule for a public link instead of a special case for the parameter this feature added.
export const bookNoticeSchema = z.enum(BOOK_NOTICES);

export type BookNoticeInput = z.infer<typeof bookNoticeSchema>;

export const bookQuerySchema = z.object({
  service: serviceIdSchema.optional(),
  date: localDateSchema.optional(),
  notice: bookNoticeSchema.optional(),
});

export type BookQuery = z.infer<typeof bookQuerySchema>;

// A public link arrives from anywhere: typed by hand, shared, truncated in a message. Every way it
// can be wrong is hostile input, which the page answers with a state of its own, so it is neither
// logged nor thrown here. A fault in this code looks different: it throws, and the route's error
// boundary catches it.
export type BookQueryRead =
  | { status: "usable"; query: BookQuery }
  | { status: "hostile_input"; issues: ValidationIssue[] };

export function readBookQuery(input: unknown): BookQueryRead {
  const parsed = parseWith(bookQuerySchema, input);

  return parsed.ok
    ? { status: "usable", query: parsed.data }
    : { status: "hostile_input", issues: parsed.issues };
}
