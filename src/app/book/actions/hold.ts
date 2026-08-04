"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { bookHref, holdHref, type BookNotice } from "@/lib/links";
import { logger } from "@/lib/logger";
import { rateLimitKeyFor, takeRequest } from "@/proxy";
import { holdSlot, type HoldRefusal, type HoldResult } from "@/services/hold";
import { SlotGridError } from "@/services/slots";
import { describeIssues, holdRequestSchema, parseWith } from "@/validation";

// A service whose stored row cannot produce a grid. Not a HoldRefusal, because the hold never ran:
// readSlots throws on such a row rather than answering, and the picker names the service instead of
// linking to it, so the only way to reach this is a form built by hand against a service the page
// would not offer.
type Outcome = HoldResult | { status: "degraded" };
