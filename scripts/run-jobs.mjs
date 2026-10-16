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
