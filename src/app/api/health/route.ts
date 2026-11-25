import { connection } from "next/server";

import { logger } from "@/lib/logger";
import {
  checkApplicationHealth,
  type DatabaseReadiness,
} from "@/services/health";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
} as const;

export function createHealthHandler(
  options: {
    beforeProbe?: () => Promise<void>;
    checkReadiness?: () => Promise<DatabaseReadiness>;
    observeUnhealthy?: (reason: string) => void;
  } = {},
) {
  const beforeProbe = options.beforeProbe ?? (() => connection());
  const checkReadiness = options.checkReadiness ?? checkApplicationHealth;
  const observeUnhealthy =
    options.observeUnhealthy ??
    ((reason) => logger.warn("health.database.unready", { reason }));

  return async function GET(): Promise<Response> {
    await beforeProbe();

    const readiness = await checkReadiness();

    if (!readiness.ready) {
      observeUnhealthy(readiness.sentence);
      return Response.json(
        { status: "unhealthy", database: "not_ready" },
        { status: 503, headers: NO_STORE_HEADERS },
      );
    }

    return Response.json(
      { status: "ok", database: "ready" },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  };
}

export const GET = createHealthHandler();
