import Link from "next/link";

import { StateMessage } from "@/components/state-message";
import { Button } from "@/components/ui/button";
import { DASHBOARD_PATH } from "@/lib/links";

export default function BookingDetailNotFound() {
  return (
    <StateMessage
      title="Booking not found"
      description="No booking matches that identifier, or the link is incomplete."
    >
      <Button asChild>
        <Link href={DASHBOARD_PATH}>Back to bookings</Link>
      </Button>
    </StateMessage>
  );
}
