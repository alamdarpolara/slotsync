// The URL is the booking page's only state, so the links that change it are built here: encoded
// rather than concatenated, with absent parameters left out so a shared link stays readable.
const BOOK_PATH = "/book";

// The refusals a customer may be told about, in the URL's own words. Written down here rather than in
// the schema or the copy table because all three need the same list and a second one could only drift
// from the first. The reason a hold can be refused that is *not* here — a window too wide to lock — is
// about the catalogue rather than the request: it is logged and never carried in a link, because a
// customer can do nothing about it and a sentence about it would only read as a failure they caused.
//
// The seventh is the limiter's, and it is here rather than in `PAY_NOTICES` because it is not a payment
// outcome: no provider was asked anything, so there is no order-failure reason to name. That matters
// twice over. `PAY_NOTICES` is the provider's six reasons verbatim and a case asserts the two lists
// agree, so a limiter's word inside it would break a guarantee about something else entirely. And the
// honest sentence for a held-back request is not `just_taken` — the Feature 7 README promised that one
// and it is true of a hold and false of a payment, because nobody took the time.
export const BOOK_NOTICES = [
  "unknown_service",
  "service_inactive",
  "price_unavailable",
  "slot_not_offered",
  "just_taken",
  "hold_already_exists",
  "too_many_attempts",
] as const;

export type BookNotice = (typeof BOOK_NOTICES)[number];

export function bookHref(selection: {
  service?: string;
  date?: string | null;
  // Carried only when there is something to say: a link back to a day with nothing to explain stays
  // the short one a visitor can read.
  notice?: BookNotice | null;
}): string {
  const params = new URLSearchParams();

  if (selection.service !== undefined) {
    params.set("service", selection.service);
  }

  if (selection.date) {
    params.set("date", selection.date);
  }

  if (selection.notice) {
    params.set("notice", selection.notice);
  }

  const query = params.toString();

  return query === "" ? BOOK_PATH : `${BOOK_PATH}?${query}`;
}

// The six refusals a payment can be answered with, in the URL's own words. A second vocabulary
// beside `BOOK_NOTICES` rather than six more members inside it, because these are about paying for a
// hold that exists and those are about a time that could not be held: they are rendered on different
// pages, they are reached by different forms, and one list holding both would let a booking-page
// notice be carried to a hold page where nothing renders it.
//
// The six names are the provider's six order-failure reasons verbatim, so a refusal the pay action
// can answer with is either a word from this list or no word at all, and inventing a seventh would
// mean writing a sentence nobody asked for. `src/lib` sits below `src/services` and may not import
// the union it mirrors, so a case reads that union out of its own source and asserts the two lists
// agree rather than leaving them to happen to.
//
// Six and not all nine of `OrderRefusal`, because the other three — `hold_not_found`, `hold_ended`
// and `price_unavailable` — are about the hold rather than the payment. The hold page reads the
// hold, so it already renders those three from the row, and a word in the link would be a second
// source for a fact the page can see for itself. Which of the six happened is the log's business;
// the customer gets the sentence the page has for it.
export const PAY_NOTICES = [
  "timeout",
  "refused",
  "unavailable",
  "malformed",
  "duplicate",
  "not_configured",
] as const;

export type PayNotice = (typeof PAY_NOTICES)[number];

// The address of one hold, with nothing appended, which is not the booking page's state and so is
// not built by bookHref: one identifier and nothing to leave out. The identifier is the only thing
// standing between a visitor and somebody else's hold, so it is encoded here rather than
// concatenated by whichever caller has one. Its own export because the pay-submission cookie is
// scoped to exactly this path: a cookie scoped to `/book` would ride along with every request the
// booking surface makes, and would outlive the hold it describes.
export function holdPath(holdId: string): string {
  return `${BOOK_PATH}/hold/${encodeURIComponent(holdId)}`;
}
