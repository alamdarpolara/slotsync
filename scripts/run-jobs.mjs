import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BUNDLED_RUNTIME = path.join(ROOT, "dist", "jobs-runtime.cjs");

function loadRuntime() {
  if (existsSync(BUNDLED_RUNTIME)) {
    return require(BUNDLED_RUNTIME);
  }

  require("../tests/support/load-typescript.cjs").install();
  return {
    ...require("@/db/preflight"),
    ...require("@/db"),
    ...require("@/lib/logger"),
    ...require("@/services/jobs"),
  };
}

const {
  checkDatabaseReadiness,
  closeDb,
  formatStructuredLog,
  runScheduledSweeps,
  serializeJobLogRecord,
  startScheduler,
} = loadRuntime();

function writeLog(record) {
  const line = `${serializeJobLogRecord(record)}\n`;
  if (record.level === "error") {
    process.stderr.write(line);
  } else {
    process.stdout.write(line);
  }
}

async function main() {
  const readiness = await checkDatabaseReadiness();
  if (!readiness.ready) {
    process.stderr.write(`database: ${readiness.sentence}\n`);
    process.exitCode = 1;
    return;
  }

  const once = process.argv.includes("--once");
  if (once) {
    try {
      await runScheduledSweeps({ log: writeLog });
    } finally {
      await closeDb();
    }
    return;
  }

  const scheduler = startScheduler({ log: writeLog });
  let shuttingDown = false;

  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    await scheduler.stop();
    await closeDb();
  };

  process.once("SIGINT", () => {
    void shutdown();
  });
  process.once("SIGTERM", () => {
    void shutdown();
  });
}

main().catch(async (error) => {
  process.stderr.write(
    `${formatStructuredLog("error", "job.runner.fatal", { error })}\n`,
  );
  await closeDb().catch(() => undefined);
  process.exitCode = 1;
});
