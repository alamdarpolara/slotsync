import { connection } from "next/server";

import { logger } from "@/lib/logger";
import {
  checkApplicationHealth,
  type DatabaseReadiness,
} from "@/services/health";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
} as const;

