import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const DEFAULT_VUS = 1000;
const FALLBACK_VUS = 1000;
const HIGH_CONCURRENCY_THRESHOLD = 5000;
const MIN_AVAILABLE_RAM_MB_FOR_10K = 2400;
