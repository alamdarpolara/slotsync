import { HOLD_MINUTES } from "@/config/booking";
import type { BookNotice, PayNotice } from "@/lib/links";
import type { PageState } from "@/services/booking";
import type { HoldPageState } from "@/services/hold";
import type { PaymentReturnState } from "@/services/payments/return";

// The states that need a sentence of their own. The other three are the page working rather than
// explaining itself: the picker and the list of times are their own content, and a service that is
// not offered is answered by the route's not-found boundary.
export type ExplainedState = Exclude<
  PageState,
  "picker" | "slots" | "service_not_found"
>;

export type StateCopy = {
  title: string;
  description: string;
};

// One honest sentence per state, and nothing that promises a booking this page cannot make. No
// sentence names the day either: the navigator above the notice already shows which day is being
// explained, and a second copy of it could only disagree with the first.
export function copyFor(state: ExplainedState): StateCopy {
  switch (state) {
    case "not_configured":
      return {
        title: "Not booking yet",
        description:
          "This business has not finished setting up, so there are no times to show. Please check back later.",
      };

    case "no_services":
      return {
        title: "Nothing to book yet",
        description:
          "This business has not published any services. Please check back later.",
      };

    case "malformed_link":
      return {
        title: "That link does not open a day",
        description:
          "Something in this address is not a service or a date this page can read. Choose a service to see the times that are free.",
      };

    // The row is stored with a duration that cannot sit on the grid, which is the business's to
    // fix. Saying "try again later" would promise a change nobody has made.
    case "service_degraded":
      return {
        title: "This service cannot be booked online",
        description:
          "Its times cannot be worked out, so it is not offered here. Please choose one of the other services.",
      };

    // Written as an exception on that date, which is a decision rather than a routine.
    case "closed_date":
      return {
        title: "Closed on this day",
        description:
          "The business is closed and is not taking bookings. Please try another day.",
      };

    // No hours for that weekday, which is the routine rather than a decision about one date.
    case "day_not_operated":
      return {
        title: "Not open on this day",
        description:
          "The business does not take bookings on this day of the week. Please try another day.",
      };

    // Also the answer for today once the last hour has gone, so it does not say "that day is over".
    case "all_slots_past":
      return {
        title: "That day has already gone",
        description:
          "Every hour of it is in the past, so there is nothing left to show. Please try a later day.",
      };

    case "no_slots_left":
      return {
        title: "No times left on this day",
        description:
          "Every time on this day is already taken. Please try another day.",
      };
  }
}

// What choosing one of the times does, said above them rather than on the page the choice lands on:
// ten minutes is a consequence a visitor should know about before clicking, not after. The number is
// the config that decides it, so the sentence cannot outlive the duration, and the second half is the
// honest limit — holding a time is not booking one. It used to end by saying this page cannot take a
// booking, which was true while a hold was the last step anybody reached; the hold page now has a pay
// step on it, so the sentence says where a booking becomes one instead of denying it can.
export function holdLine(minutes: number = HOLD_MINUTES): string {
  return `Choosing a time holds it for ${minutes} minutes. It is not a booking — the payment page it leads to is where one is made.`;
}

// The states a hold address answers with that need words. `unknown` is absent for the reason
// `service_not_found` is: an address matching no row is answered by the route's not-found boundary,
// which is a page rather than a sentence, and a sentence here would be a second answer to one
// question.
export type ExplainedHoldState = Exclude<HoldPageState, "unknown">;

// The words around the one clock this page exists to show: the instant the hold ends. Written as the
// pieces either side of two elements rather than as a template, because both values are rendered as
// <time> elements carrying what they mean — a template would have to interpolate strings, and then a
// screen reader would read a wall clock with no instant behind it and a browser would have nothing to
// convert. No number lives in any piece: the only numbers the sentence carries are the formatters'.
//
// The date is named every time rather than only when it differs from the slot's, because a hold runs
// ten minutes from the request and a request is usually made before the day it is for: "until 23:38"
// beside a row saying the time is tomorrow morning is the one ambiguity this page exists to remove, and
// a rule that named the date only at midnight would leave it in place all day.
export const HELD_UNTIL = {
  before: "Held for you until",
  between: "on",
  after: ".",
} as const;

// One honest sentence per state a hold can be in when somebody reads the address. Nothing here
// promises a booking, because holding a time is not booking one: the live state points at the form that
// is what makes one, and the other four describe a hold that has ended, where that form is not on the
// page and no sentence may imply it is. No sentence blames the visitor for a hold that ended either,
// which is a fact about ten minutes rather than a fault of theirs.
//
// The four states below `not_configured` are the same hold at four moments, so they share their
// subject and differ in what is true of it — which is the point of giving each one words rather than
// one sentence for all four: a visitor who reloads after the ten minutes has to be told the hold has
// ended, and a visitor who reloads a hold somebody let go has to be told something different.
export function holdCopyFor(state: ExplainedHoldState): StateCopy {
  switch (state) {
    // The row is there but there is no clock to describe it in: no settings row, or a timezone Intl
    // does not recognise. Not the picker's sentence, because the fact is not the same — a time cannot
    // be shown at all there, whereas here one time exists and cannot be placed on a wall clock.
    case "not_configured":
      return {
        title: "The times on this page cannot be shown",
        description:
          "This business has not finished setting up, so there is no clock to say when a held time ends. Please check back later.",
      };

    case "live":
      return {
        title: "That time is being held for you",
        // The step below this sentence is the form that collects the details a booking is made from,
        // so the sentence names it rather than denying the page can book — a claim about the page's
        // own contents, which is the one kind of claim it can make without reading anything else.
        description:
          "It is not a booking yet. Holding a time keeps it off the list while you decide, and the form below is what turns it into one.",
      };

