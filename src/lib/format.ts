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
