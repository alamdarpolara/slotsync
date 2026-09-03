import * as z from "zod";

// The three customer details a confirmed booking cannot lack.
//
// `bookings.customer_name`, `customer_email` and `customer_phone` have existed since migration
// `0000` as nullable text, and `bookings_confirmed_has_customer` has required all three once
// `status = 'confirmed'` since Feature 7 — a guarantee nothing could satisfy until now, because
// nothing wrote them. This module is what makes that check reachable: three fields, all required,
// and nothing optional beside them. A hold still carries NULL rather than a placeholder, because a
// row reading `customer@example.com` is a lie in production data.
//
// Two rules here are about storage rather than about politeness. The email is lowercased, because
// `bookings_customer_email_idx` is meant to be a customer history and three spellings of one address
// are three customers to an index. The phone is normalised to E.164, because a number stored in the
// shape somebody typed it in cannot be dialled by anything that reads it later. Neither is a
// presentation choice, and neither is undone on the way out.
//
// Nothing here is ever sent to a payment provider, and nothing here is ever logged: `describeIssues`
// prints a path and a code and never a value, and every message below describes the requirement
// rather than quoting what was typed, so a refusal cannot carry a phone number into a log.

// The part of a phone number a bare national form needs supplied: the dialling code, how many digits
// the national form has, and the trunk prefix that introduces it locally and is dropped in E.164.
export type PhoneRegion = {
  diallingCode: string;
  nationalDigits: number;
  trunkPrefix: string;
};

// Keyed by the CANONICAL IANA zone, not by the spelling a settings row happens to hold. That matters:
// `isKnownTimezone` in the service layer accepts any zone Intl accepts, and Intl accepts aliases, so a
// business can be stored as `Asia/Kolkata` or as `Asia/Calcutta` and mean the same place — as can
// `US/Eastern` and `America/New_York`. A table keyed on the literal string would refuse the bare
// numbers of a business depending on which spelling its owner typed, which is not a difference
// anybody can see. `Intl.supportedValuesOf("timeZone")` lists only the canonical forms, which is how
// the two keys below were chosen: `Asia/Kolkata` is not in that list and `Asia/Calcutta` is.
//
// Two entries, deliberately. This is not a dialling-code database and it does not become one: a zone
// that is not here refuses the bare form and asks for the international one, which always works, so
// the cost of a missing entry is one extra field a customer has to fill in rather than a number
// silently stored wrong. A wrong dialling code inferred from a zone is the failure this avoids.
const REGION_FOR_CANONICAL_ZONE: Readonly<Record<string, PhoneRegion>> = {
  "Asia/Calcutta": {
    diallingCode: "+91",
    nationalDigits: 10,
    trunkPrefix: "0",
  },
  "America/New_York": {
    diallingCode: "+1",
    nationalDigits: 10,
    trunkPrefix: "",
  },
};

// The canonical spelling of a zone, or undefined for one Intl refuses. `resolvedOptions().timeZone` is
// the canonicalisation: it answers `Asia/Calcutta` for `Asia/Kolkata`, `America/New_York` for
// `US/Eastern` and `UTC` for `Etc/UTC`, and it throws for a zone that does not exist.
export function canonicalTimezone(timezone: string): string | undefined {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
    }).resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

// The region a bare national number is read in, or undefined when the zone implies none. `UTC` is the
// case worth naming: it is a real zone, a business can legitimately be set to it, and it implies no
// country at all — so it has no dialling code and a bare number under it is refused rather than
// guessed at.
export function regionForTimezone(timezone: string): PhoneRegion | undefined {
  const canonical = canonicalTimezone(timezone);

  return canonical === undefined
    ? undefined
    : REGION_FOR_CANONICAL_ZONE[canonical];
}

// E.164: a plus, then seven to fifteen digits, the first of which is not a zero. The first-digit rule
// is what keeps a trunk prefix from being read as a country code.
const E164_PATTERN = /^\+[1-9]\d{6,14}$/;

// Spaces, dashes, parentheses and dots carry no meaning in a phone number and are the only
// punctuation removed. A slash or a letter is not formatting and is refused rather than cleaned.
const FORMATTING_PATTERN = /[\s\-().]/g;

const NAME_REQUIRED = "Must be the name the booking is for";
const NAME_EMPTY = "Must not be empty";
const NAME_TOO_LONG = "Must be 100 characters or fewer";
const NAME_ONLY_DIGITS = "Must be a name, not a string of digits";

const EMAIL_REQUIRED = "Must be an email address a confirmation can be sent to";
const EMAIL_SHAPE = "Must be a real email address";

const PHONE_REQUIRED = "Must be a phone number the business can call";
const PHONE_NOT_DIGITS =
  "Must contain only digits, and the spaces, dashes and parentheses that group them";
const PHONE_INTERNATIONAL_SHAPE =
  "Must be a plus followed by the country code and the national number, with no trunk prefix";
const PHONE_ASK_INTERNATIONAL =
  "Must start with + and the country code, because this business's timezone does not say which country a bare number belongs to";
const PHONE_WRONG_LENGTH =
  "Must be the national number for this business's country, or start with + and the country code";

export type PhoneRead =
  { ok: true; value: string } | { ok: false; message: string };

// One bare national number read in the region the business's timezone implies, or one international
// number read as itself. Exported beside the schema because the answer is the interesting part: a
// refusal has to say which of the two forms would have worked, and that is a sentence about the
// region rather than about the digits.
export function readCustomerPhone(raw: string, timezone: string): PhoneRead {
  const cleaned = raw.trim().replace(FORMATTING_PATTERN, "");

  if (cleaned === "") {
    return { ok: false, message: PHONE_REQUIRED };
  }

  // An international number is read as itself and owes nothing to the timezone, so it works under
  // every zone including one this table has never heard of. That is what makes refusing the bare form
  // safe: no customer is blocked, only asked for the one form that cannot be misread.
  if (cleaned.startsWith("+")) {
    return E164_PATTERN.test(cleaned)
      ? { ok: true, value: cleaned }
      : { ok: false, message: PHONE_INTERNATIONAL_SHAPE };
  }

  if (!/^\d+$/.test(cleaned)) {
    return { ok: false, message: PHONE_NOT_DIGITS };
  }

  const region = regionForTimezone(timezone);

  if (region === undefined) {
    return { ok: false, message: PHONE_ASK_INTERNATIONAL };
  }

  // The trunk prefix introduces a national number locally and is dropped in E.164, so `09876543210`
  // and `9876543210` are the same Indian number. A zone with no trunk prefix strips nothing, which is
  // why the empty prefix is a value in the table and not an absent one.
  const national =
    region.trunkPrefix !== "" && cleaned.startsWith(region.trunkPrefix)
      ? cleaned.slice(region.trunkPrefix.length)
      : cleaned;

  // Refused rather than interpreted. An eleven-digit American number might be a ten-digit one with the
  // country code typed in front, and guessing that would store a number whose first digit is a
  // country code somebody already supplied — right often enough to be trusted and wrong silently
  // when it is not. The message names the form that cannot be misread.
  if (national.length !== region.nationalDigits) {
    return { ok: false, message: PHONE_WRONG_LENGTH };
  }

  return { ok: true, value: `${region.diallingCode}${national}` };
}
