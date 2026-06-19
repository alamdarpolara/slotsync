import Link from "next/link";

import { StateMessage } from "@/components/state-message";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <StateMessage
      title="Page not found"
      description="The page you were looking for does not exist, or it has moved."
    >
      <Button asChild>
        <Link href="/">Back to the home page</Link>
      </Button>
    </StateMessage>
  );
}
