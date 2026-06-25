import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, "..");

const POSTGRES_SCHEME = /^postgres(ql)?:\/\//i;
const PLACEHOLDER_HOST = /\/\/USER:PASSWORD@HOST(?::|\/|$)/i;

