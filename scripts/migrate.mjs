import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, "..");
const BUNDLED_RUNTIME = path.join(ROOT, "dist", "migrate-runtime.cjs");

function loadRuntime() {
  if (existsSync(BUNDLED_RUNTIME)) {
    return require(BUNDLED_RUNTIME);
  }

  require("../tests/support/load-typescript.cjs").install();
  const { drizzle } = require("drizzle-orm/node-postgres");
  const { migrate } = require("drizzle-orm/node-postgres/migrator");
  const { Pool } = require("pg");
  const { checkDatabaseReadiness } = require("@/db/preflight");
  const { formatStructuredLog } = require("@/lib/logger");

  return {
    Pool,
    checkDatabaseReadiness,
    drizzle,
    formatStructuredLog,
    migrate,
  };
}
