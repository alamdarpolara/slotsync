import { formatStoredPrice, isKnownCurrency } from "@/lib/format";
import type { BookNotice } from "@/lib/links";
import { logger } from "@/lib/logger";
import type { BookQueryRead } from "@/validation";

import { listBookableServices, type ServiceRow } from "./services";
import { readBusinessContext, type BusinessContext } from "./business";
import {
  fitsSlotGrid,
  readSlots,
  SlotGridError,
  type EmptyDayReason,
  type Slot,
} from "./slots";
import { todayIn, zoneLabelFor } from "./time";

// The states the page can be in. Nine of them tell a visitor why there is nothing to book; the other
// two are the page working, showing the picker or a grid of slots.
export type PageState =
  | "not_configured"
  | "no_services"
  | "malformed_link"
  | "service_not_found"
  | "service_degraded"
  | "picker"
  | "closed_date"
  | "day_not_operated"
  | "all_slots_past"
  | "no_slots_left"
  | "slots";

// What became of the service the link named. The union keeps an impossible fact out of reach: only
// a service the page can offer has a day to describe, so no other member carries one.
export type SelectedService =
  | { state: "none" }
  | { state: "missing" }
  | { state: "degraded" }
  | { state: "offered"; day: EmptyDayReason | null };

// Everything the decision needs and nothing it could read, so it stays a pure function.
export type PageFacts = {
  // A settings row exists, and its timezone is one Intl recognises.
  configured: boolean;
  // How many services the catalogue offers.
  serviceCount: number;
  // What the link parser made of the URL.
  link: BookQueryRead["status"];
  selected: SelectedService;
};

// One decision in one order, so the page cannot disagree with itself about what it is showing. The
// funnel runs from what the business is to what the visitor asked for: a page that cannot show a
// single time says so before it comments on a URL, and once a step fires the ones below it are
// unreachable, which is why no later step has to defend against an earlier one.
export function decidePageState(facts: PageFacts): PageState {
  if (!facts.configured) {
    return "not_configured";
  }

  if (facts.serviceCount === 0) {
    return "no_services";
  }

  // A URL is written by visitors, so one that cannot be honoured is answered before the day it asks
  // about, and fixing it is something the visitor can do.
  if (facts.link === "hostile_input") {
    return "malformed_link";
  }

  const { selected } = facts;

  if (selected.state === "missing") {
    return "service_not_found";
  }

  // A stored row that cannot produce a grid degrades this service alone; the picker still works.
  if (selected.state === "degraded") {
    return "service_degraded";
  }

  if (selected.state === "none") {
    return "picker";
  }

  switch (selected.day) {
    case "closed_date":
      return "closed_date";
    case "no_hours":
      return "day_not_operated";
    case "all_past":
      return "all_slots_past";
    case "fully_booked":
      return "no_slots_left";
    case null:
      return "slots";
  }
}

// What a public page may show about a service. The owner's columns are not in it, so a template
// cannot render one by accident.
export type OfferedService = {
  id: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  price: number;
  currency: string;
  // False when the duration is not a whole number of grid steps, so no date can produce a slot for
  // it and readSlots would refuse it. The picker names such a service rather than linking to it:
  // every link to it would answer with the degraded notice, whichever day it asked for.
  bookable: boolean;
};

// A stored row that cannot produce a grid, reported rather than thrown so the page can go on.
export type DegradedService = {
  serviceId: string;
  reason: SlotGridError["reason"];
  message: string;
};

// A price the page cannot show at all, reported for the whole read rather than per row: the codes
// are distinct and in catalogue order, the count says how much of the picker is affected, and the
// stored labels say what is in the row — the one place the bare integer is still read, since a
// customer is told the price is unavailable instead.
export type UnformattablePrices = {
  codes: string[];
  serviceCount: number;
  storedPrices: string[];
};

export type BookingPageOptions = {
  // One clock read for the whole page, so the default date and the grid describe one moment.
  now?: Date;
  // Loud by default; the suite collects findings instead of reading the console.
  onDegraded?: (finding: DegradedService) => void;
  // Also loud by default, and also once per read. The formatter itself says nothing, so this is the
  // only place an unformattable price is reported.
  onUnformattablePrices?: (finding: UnformattablePrices) => void;
};

export type BookingPage = {
  state: PageState;
  // Null only when the business has not been set up, the one state with no header to show.
  business: { name: string; timezone: string } | null;
  holdMinutes: number | null;
  // What the picker lists, and the one of them the link selected.
  services: OfferedService[];
  selected: OfferedService | null;
  // The local date the slots belong to. Null when the link could not be read at all.
  date: string | null;
  // Today where the business is, from the same instant the date and the grid came from, so the
  // navigator can tell a past day from a future one without reading the clock again.
  today: string | null;
  // How the business's zone reads on the day being shown, such as "Eastern Daylight Time
  // (GMT-04:00)". It follows the displayed date rather than the request, so a link to a day on the
  // other side of a transition names the offset that day's times actually have. Null with the date.
  zoneLabel: string | null;
  // Empty unless the state is "slots".
  slots: Slot[];
  // What the link said about the visitor's last attempt, or null when it said nothing. Additive
  // rather than a state of its own: a refusal explains the times below it and does not replace them,
  // so the day still shows whatever it has, and decidePageState never sees this field. Null when the
  // link could not be read at all, because then nothing in it can be trusted — the notice included.
  notice: BookNotice | null;
};

function warnDegraded(finding: DegradedService): void {
  logger.warn("booking.service_degraded", {
    serviceId: finding.serviceId,
    message: `Service ${finding.serviceId} cannot be offered: ${finding.message}`,
  });
}

function warnUnformattablePrices(finding: UnformattablePrices): void {
  const services =
    finding.serviceCount === 1
      ? "1 service"
      : `${finding.serviceCount} services`;

  logger.warn("booking.unformattable_prices", {
    serviceCount: finding.serviceCount,
    codes: finding.codes,
    message: `Cannot show a price for ${services}: no exponent is known for ${finding.codes.join(", ")}. Stored as ${finding.storedPrices.join(", ")}.`,
  });
}

// The grid step is a parameter rather than a second read: the settings row is already in hand when
// the catalogue is projected, and asking for it again would be a statement the page does not need.
// It also cannot be defaulted — `.map(offeredService)` would hand the array index to a second
// parameter and every service after the first would be judged against a grid of 1, 2, 3 minutes.
function offeredService(
  row: ServiceRow,
  slotIntervalMinutes: number,
): OfferedService {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    durationMinutes: row.durationMinutes,
    price: row.price,
    currency: row.currency,
    bookable: fitsSlotGrid(row.durationMinutes, slotIntervalMinutes),
  };
}

