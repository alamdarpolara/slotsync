// Money and durations as text. Values in, text out: nothing here reads a stored row or converts an
// instant, because lib sits below the layers that do.

// Pinned rather than taken from the machine running the build, so the same values give the same text
// everywhere. It decides the separators and the unit names, never the amount.
const DEFAULT_LOCALE = "en-US";
const MINUTES_PER_HOUR = 60;

// The codes Intl can describe, asked of Intl rather than written down here. A list in this file
// would be a second opinion about money that could only drift from the first, and it would go stale
// the day a currency was added or withdrawn. Read once: the answer does not change in a process.
const KNOWN_CURRENCY_CODES: ReadonlySet<string> = new Set(
  Intl.supportedValuesOf("currency"),
);

// Whether Intl knows the code well enough to say how many minor units make one of it. Three letters
// is not the test. Intl happily formats a well-formed code it has never heard of, showing the code
// as its own symbol and assuming two decimals, so "it did not throw" would hide a guess that moves
// the amount by a factor of a hundred. A value padded by char(3) is unknown as well.
export function isKnownCurrency(currency: string): boolean {
  return KNOWN_CURRENCY_CODES.has(currency);
}

// Whether Intl recognises an IANA time zone identifier. Shared between validation and services so
// there is one timezone authority across the application.
export function isKnownTimezone(timezone: string): boolean {
  const trimmed = timezone.trim();

  if (trimmed === "") {
    return false;
  }

  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed });

    return true;
  } catch {
    return false;
  }
}

export function supportedTimezones(): readonly string[] {
  return Intl.supportedValuesOf("timeZone");
}

// A price a customer is shown, or null when the code beside it has no exponent to divide by. The
// code is stored data rather than a caller's mistake — currency is char(3), so a row written short
// reads back padded — and no amount at all is better than one moved by a guessed hundred, which for
// a currency with no minor unit would be wrong by a factor of a hundred. The sentence a customer
// reads instead belongs to the page that shows it, so the caller decides those words. A locale tag
// Intl cannot parse throws, as it does in every formatter below, because that is a caller's mistake
// rather than a stored value.
//
// Nothing is logged here. This runs once per rendered row, so a page listing four services that
// share one bad code would say the same thing four times; the read that owns the page reports the
// codes it found once for the whole render instead.
export function formatPrice(
  minorUnits: number,
  currency: string,
  locale: string = DEFAULT_LOCALE,
): string | null {
  if (!isKnownCurrency(currency)) {
    return null;
  }

  const formatter = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
  });

  // The exponent belongs to the code: zero for JPY, three for KWD, so no 100 is hardcoded. A
  // currency formatter always resolves one; zero would keep the amount whole if it ever did not.
  const digits = formatter.resolvedOptions().maximumFractionDigits ?? 0;

  return formatter.format(minorUnits / 10 ** digits);
}

// What is stored, undivided: the code and the integer. For the one log line per render and for the
// owner's read of a row only they can fix — never for a customer, who gets the page's own sentence.
// It sits beside formatPrice so the two shapes of one value cannot drift apart.
export function formatStoredPrice(
  minorUnits: number,
  currency: string,
): string {
  return `${currency.trim()} ${minorUnits}`.trim();
}

