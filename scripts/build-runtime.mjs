import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const esbuild = require("esbuild");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST_DIR = path.join(ROOT, "dist");

mkdirSync(DIST_DIR, { recursive: true });

const sharedOptions = {
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  absWorkingDir: ROOT,
  tsconfig: path.join(ROOT, "tsconfig.json"),
  external: ["pg"],
  logLevel: "warning",
};

await esbuild.build({
  ...sharedOptions,
  stdin: {
    contents: `
      export { checkDatabaseReadiness } from "@/db/preflight";
      export { closeDb } from "@/db";
      export { formatStructuredLog } from "@/lib/logger";
      export {
        runScheduledSweeps,
        serializeJobLogRecord,
        startScheduler,
      } from "@/services/jobs";
    `,
    resolveDir: ROOT,
    sourcefile: "jobs-runtime-entry.ts",
    loader: "ts",
  },
  outfile: path.join(DIST_DIR, "jobs-runtime.cjs"),
});

await esbuild.build({
  ...sharedOptions,
  stdin: {
    contents: `
      export { drizzle } from "drizzle-orm/node-postgres";
      export { migrate } from "drizzle-orm/node-postgres/migrator";
      export { Pool } from "pg";
      export { checkDatabaseReadiness } from "@/db/preflight";
      export { formatStructuredLog } from "@/lib/logger";
    `,
    resolveDir: ROOT,
    sourcefile: "migrate-runtime-entry.ts",
    loader: "ts",
  },
  outfile: path.join(DIST_DIR, "migrate-runtime.cjs"),
});
