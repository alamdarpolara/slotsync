import Link from "next/link";

import { StateMessage } from "@/components/state-message";
import { Button } from "@/components/ui/button";
import { DASHBOARD_SERVICES_PATH } from "@/lib/links";

export default function ServicesNotFound() {
  return (
    <StateMessage
      title="Services page not found"
      description="That service catalogue address does not exist."
    >
      <Button asChild>
        <Link href={DASHBOARD_SERVICES_PATH}>Back to services</Link>
      </Button>
    </StateMessage>
  );
}
