import Link from "next/link";

import { StateMessage } from "@/components/state-message";
import { Button } from "@/components/ui/button";
import { DASHBOARD_AVAILABILITY_PATH } from "@/lib/links";

export default function AvailabilityNotFound() {
  return (
    <StateMessage
      title="Availability page not found"
      description="That availability address does not exist."
    >
      <Button asChild>
        <Link href={DASHBOARD_AVAILABILITY_PATH}>Back to availability</Link>
      </Button>
    </StateMessage>
  );
}
