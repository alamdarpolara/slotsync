import { headers } from "next/headers";

import { logger } from "@/lib/logger";
import {
  OWNER_RATE_LIMIT_MAX_REQUESTS,
  rateLimitKeyFor,
  takeRequest,
} from "@/proxy";
import { NotOwnerError, requireOwner } from "@/services/owner";

import { denied, limited, type ActionOutcome } from "./outcome";

