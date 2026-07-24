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
