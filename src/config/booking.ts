// How long a hold keeps a slot off the grid before the sweep gives it back.
//
// One number, named once. The hold path composes it with `shiftByMinutes` from `@/lib/ranges` — the
// same instant arithmetic that widens a booking by its service's buffer — so a hold lasts this many
// minutes of elapsed time and never this many minutes of wall clock, and no second piece of date
// arithmetic grows beside it. The constant stays a constant: the arithmetic belongs to the service
// that owns the hold, not here.
//
// `business_settings.hold_minutes` has existed since migration `0001`, is `NOT NULL` with a
// positivity check, arrives on every settings row and is read by nothing. That is deliberate rather
// than an oversight, and it is written down here because a column that looks like a setting is a trap:
// making the duration owner-configurable is a decision nobody has taken, so it does not get taken by
// accident in a later diff. `tests/hold-duration.test.cjs` fails if any file under `src/` outside the
// schema mentions it.
export const HOLD_MINUTES = 10;

// Maximum rows returned per page on the owner bookings list (/dashboard) and the default inclusive
// forward horizon in business-local calendar days when no date filter is supplied.
export const OWNER_BOOKINGS_PAGE_SIZE = 50;
export const OWNER_BOOKINGS_DEFAULT_RANGE_DAYS = 14;

export const PAYMENT_REGIONS = ["india", "worldwide"] as const;
export type PaymentRegion = (typeof PAYMENT_REGIONS)[number];

export const CLOCK_FORMATS = ["24h", "12h"] as const;
export type ClockFormat = (typeof CLOCK_FORMATS)[number];

export const DEFAULT_MIN_BOOKING_NOTICE_MINUTES = 0;
export const DEFAULT_MAX_BOOKING_HORIZON_DAYS = 90;

export const INDIA_REGION_CURRENCY = "INR";
export const WORLDWIDE_DEFAULT_CURRENCY = "USD";

export function defaultCurrencyForRegion(region: PaymentRegion): string {
  return region === "india"
    ? INDIA_REGION_CURRENCY
    : WORLDWIDE_DEFAULT_CURRENCY;
}

// India prices every service in INR; Worldwide sets USD when moving off INR and preserves any
// existing non-INR currency (such as EUR or GBP).
export function resolveServiceCurrencyForRegion(
  region: PaymentRegion,
  currentCurrency: string,
): string {
  const folded = currentCurrency.trim().toUpperCase();

  if (region === "india") {
    return INDIA_REGION_CURRENCY;
  }

  if (folded.length > 0 && folded !== INDIA_REGION_CURRENCY) {
    return currentCurrency.trim().toUpperCase();
  }

  return WORLDWIDE_DEFAULT_CURRENCY;
}

export function inferPaymentRegionFromCurrencies(
  currencies: readonly string[],
): PaymentRegion {
  if (
    currencies.length > 0 &&
    currencies.every(
      (currency) => currency.trim().toUpperCase() === INDIA_REGION_CURRENCY,
    )
  ) {
    return "india";
  }

  return "worldwide";
}
