import Link from "next/link";

import { StateMessage } from "@/components/state-message";
import { Button } from "@/components/ui/button";
import { DASHBOARD_SETTINGS_PATH } from "@/lib/links";

export default function SettingsNotFound() {
  return (
    <StateMessage
      title="Settings page not found"
      description="That settings address does not exist."
    >
      <Button asChild>
        <Link href={DASHBOARD_SETTINGS_PATH}>Back to settings</Link>
      </Button>
    </StateMessage>
  );
}
