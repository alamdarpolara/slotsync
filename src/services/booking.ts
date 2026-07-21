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

