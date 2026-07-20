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
