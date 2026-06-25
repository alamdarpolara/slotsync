import { readInAppSchedulerGate, type InAppSchedulerGate } from "@/config/env";
import { logger } from "@/lib/logger";

export type RegisterInstrumentationOptions = {
  envOverrides?: Readonly<Record<string, string | undefined>>;
  start?: () => Promise<{ started: boolean }>;
};

export async function registerInstrumentation(
  options: RegisterInstrumentationOptions = {},
): Promise<InAppSchedulerGate & { started: boolean }> {
  const gate = readInAppSchedulerGate(options.envOverrides);

  if (!gate.enabled) {
    return { ...gate, started: false };
  }

  try {
    const start =
      options.start ??
      (async () => {
        // Guarded directly with NEXT_RUNTIME so Turbopack prunes the Node-only jobs graph from Edge bundles.
        if (process.env.NEXT_RUNTIME === "edge") {
          return { started: false };
        }

        const autoMigrate = await import("@/db/auto-migrate");
        await autoMigrate.ensureSchemaMigrated().catch((migrationError) => {
          logger.warn("db.auto_migrate.startup_skipped", {
            errorName:
              migrationError instanceof Error
                ? migrationError.name
                : "UnknownError",
          });
        });

        const jobs = await import("@/services/jobs");
        const result = jobs.ensureInAppSchedulerStarted();
        return { started: result.started };
      });

    const { started } = await start();

    if (started) {
      logger.info("job.scheduler.instrumentation_started", {
        reason: gate.reason,
      });
    }

    return { ...gate, started };
  } catch (error) {
    // Never crash Next.js startup if the database or environment is not ready at boot time.
    logger.error("job.scheduler.instrumentation_failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return { ...gate, started: false };
  }
}

export async function register(): Promise<void> {
  await registerInstrumentation();
}
