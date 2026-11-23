import Link from "next/link";

import { StateMessage } from "@/components/state-message";
import { Button } from "@/components/ui/button";
import { DASHBOARD_PATH } from "@/lib/links";

export default function DashboardNotFound() {
  return (
    <StateMessage
      title="Dashboard page not found"
      description="The owner dashboard page you asked for does not exist, or it has moved."
    >
      <Button asChild>
        <Link href={DASHBOARD_PATH}>Back to bookings</Link>
      </Button>
    </StateMessage>
  );
}
