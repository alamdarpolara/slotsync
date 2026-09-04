import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { PaySubmission } from "@/lib/pay-submission";
import type { RenderedHold } from "@/services/hold";

import { PAY_FIELDS, PAY_STEP } from "./state-copy";

// The pay step, and the reason it is a server component with no client half.
//
// Three fields, a hidden triplet and a submit are everything this step needs, and a plain HTML form
// delivers all of it with JavaScript off: the action it posts to is the same one a browser with
// JavaScript on posts to, and what comes back is a redirect this page renders rather than a payload
// something in the browser has to interpret. The one part of paying that genuinely needs a browser —
// a provider's own checkout opening over this page — arrives beside this component and not inside it,
