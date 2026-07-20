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

// The same address, optionally carrying the reason a payment did not happen. The reason is a name
// from the list above and never a sentence and never a value, so a shared link, a browser history
// and a proxy log each hold a word out of a fixed vocabulary rather than anything a customer typed
// or anything a provider said. The sentence stays on the page; only the name travels.
// `limited` is a third channel and not a seventh `pay` word, for the reason given above `BOOK_NOTICES`.
// It carries no value: the fact is that the limiter refused the request, and the one sentence for that
// lives in the copy table where the other six booking refusals live. A parameter with one readable
// spelling is also one a case can assert exactly, where `?limited=banana` and `?limited=1` would be two
// ways of asking the same page for the same thing.
export const LIMITED_PARAM = "limited";

// Its one readable value, named beside the parameter so the builder and the schema that reads it back
// cannot disagree about what a legible address looks like.
export const LIMITED_VALUE = "1";

export function holdHref(
  holdId: string,
  selection: { pay?: PayNotice | null; limited?: boolean } = {},
): string {
  const path = holdPath(holdId);
  const params = new URLSearchParams();

  if (selection.pay) {
    params.set("pay", selection.pay);
  }

  // Mutually exclusive in practice rather than by type: a request either reaches the payment step or is
  // refused before it, so nothing builds an address carrying both. If one ever did, both parameters
  // would be honoured and the page would render one panel, because the payment refusal is the answer
  // about the thing the customer asked for and the limiter's is an answer about the asking.
  if (selection.limited === true) {
    params.set(LIMITED_PARAM, LIMITED_VALUE);
  }

  const query = params.toString();

  return query === "" ? path : `${path}?${query}`;
}

// The page a provider redirects back to, addressed by the same identifier as the hold page because it
// is the same booking. It is a path segment and not a query parameter, and it carries no session id:
// the page reads the row and says what the row says, so nothing a provider appends to a redirect can
// change what a customer is told. A client redirect is never evidence of payment.
export function paymentReturnHref(holdId: string): string {
  return `${BOOK_PATH}/return/${encodeURIComponent(holdId)}`;
}

// An absolute address, built from a validated origin and one of the paths above. Nothing else in this
// repository builds an absolute URL — every link it renders is a path, because the origin it is served
// from is the origin a browser should ask — and the two providers are the reason that changes: a
// provider has to be told where to send a customer back to, and it cannot infer that from the request
// that created the session. The trailing slash is normalised here rather than at each call site so
// that one origin spelling cannot produce a double slash and another produce none.
export function absoluteHref(origin: string, path: string): string {
  const trimmedOrigin = origin.replace(/\/+$/, "");
  const normalisedPath = path.startsWith("/") ? path : `/${path}`;

  return `${trimmedOrigin}${normalisedPath}`;
}

export const DASHBOARD_PATH = "/dashboard";
export const DASHBOARD_AVAILABILITY_PATH = "/dashboard/availability";
export const DASHBOARD_SERVICES_PATH = "/dashboard/services";

// Builds an owner bookings list URL from the four non-PII filter fields only.
export function dashboardBookingsHref(
  filter: {
    from?: string | null;
    to?: string | null;
    status?: string | null;
    page?: number | null;
  } = {},
): string {
  const params = new URLSearchParams();

  if (filter.from) {
    params.set("from", filter.from);
  }

  if (filter.to) {
    params.set("to", filter.to);
  }

  if (filter.status) {
    params.set("status", filter.status);
  }

  if (filter.page !== undefined && filter.page !== null && filter.page > 1) {
    params.set("page", String(filter.page));
  }

  const query = params.toString();

  return query === "" ? DASHBOARD_PATH : `${DASHBOARD_PATH}?${query}`;
}

export function dashboardBookingDetailHref(bookingId: string): string {
  return `${DASHBOARD_PATH}/bookings/${encodeURIComponent(bookingId)}`;
}

export const DASHBOARD_SETTINGS_PATH = "/dashboard/settings";
export const DASHBOARD_EXPORT_CSV_PATH = "/dashboard/export/bookings";
export const DASHBOARD_EXPORT_ICS_PATH = "/dashboard/export/calendar";

export function dashboardBookingsCsvHref(
  filter: {
    from?: string | null;
    to?: string | null;
    status?: string | null;
  } = {},
): string {
  const params = new URLSearchParams();

  if (filter.from) {
    params.set("from", filter.from);
  }

  if (filter.to) {
    params.set("to", filter.to);
  }

  if (filter.status) {
    params.set("status", filter.status);
  }

  const query = params.toString();

  return query === ""
    ? DASHBOARD_EXPORT_CSV_PATH
    : `${DASHBOARD_EXPORT_CSV_PATH}?${query}`;
}

export function dashboardBookingsIcsHref(
  filter: {
    from?: string | null;
    to?: string | null;
    status?: string | null;
    bookingId?: string | null;
  } = {},
): string {
  const params = new URLSearchParams();

  if (filter.bookingId) {
    params.set("bookingId", filter.bookingId);
  } else {
    if (filter.from) {
      params.set("from", filter.from);
    }

    if (filter.to) {
      params.set("to", filter.to);
    }

    if (filter.status) {
      params.set("status", filter.status);
    }
  }

  const query = params.toString();

  return query === ""
    ? DASHBOARD_EXPORT_ICS_PATH
    : `${DASHBOARD_EXPORT_ICS_PATH}?${query}`;
}
