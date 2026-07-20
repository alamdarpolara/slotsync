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
