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
