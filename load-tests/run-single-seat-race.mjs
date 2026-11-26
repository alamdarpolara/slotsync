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
const MIN_HARD_NOFILE_FOR_10K = 22000;
const TARGET_NOFILE = 65535;
const STUDIO_TZ = "Asia/Kolkata";

function parseRequestedVus() {
  const cliArg = process.argv[2];
  const raw = cliArg ?? process.env.VUS ?? String(DEFAULT_VUS);
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 100_000) {
    throw new Error(
      `Invalid VU count "${raw}". Pass a positive integer (e.g. 1000 or 10000).`,
    );
  }
  return parsed;
}

function verifyK6Installed() {
  try {
    const out = execFileSync("k6", ["version"], { encoding: "utf8" }).trim();
    return out;
  } catch {
    throw new Error(
      "k6 is not installed or not on PATH. Install k6 first (`sudo apt-get install k6`) and re-run `npm run test:k6`.",
    );
  }
}

function readHardNofileLimit() {
  if (process.platform === "win32") return TARGET_NOFILE;
  try {
    const out = execFileSync("sh", ["-c", "ulimit -Hn"], {
      encoding: "utf8",
    }).trim();
    if (out === "unlimited") return TARGET_NOFILE;
    const n = Number.parseInt(out, 10);
    return Number.isFinite(n) ? n : 1024;
  } catch {
    return 1024;
  }
}

function readAvailableMemoryMb() {
  if (process.platform === "linux" && existsSync("/proc/meminfo")) {
    const text = readFileSync("/proc/meminfo", "utf8");
    const match = text.match(/^MemAvailable:\s+(\d+)\s+kB/m);
    if (match) {
      return Math.round(Number.parseInt(match[1], 10) / 1024);
    }
  }
  return Math.round(os.freemem() / (1024 * 1024));
}

function ensureStandaloneBuild() {
  const serverEntry = path.join(ROOT, ".next", "standalone", "server.js");
  const forceBuild = process.argv.includes("--build");
  if (!existsSync(serverEntry) || forceBuild) {
    console.log(
      "[setup] Building production standalone server (`npm run build`)...",
    );
    execFileSync("npm", ["run", "build"], {
      cwd: ROOT,
      stdio: "inherit",
    });
  }
  return serverEntry;
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const address = srv.address();
      const port = typeof address === "object" && address ? address.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function seedSingleSeatArena() {
  require("../tests/support/load-typescript.cjs").install();
  const { ensureSchemaMigrated } = require("@/db/auto-migrate");
  const { closeDb, getDb } = require("@/db");
  const {
    bookings,
    businessSettings,
    dateExceptions,
    payments,
    rateLimitBuckets,
    reminders,
    services,
    webhookEvents,
    weeklyHours,
  } = require("@/db/schema");
  const { addDays, weekdayOf } = require("@/lib/dates");
  const { todayIn } = require("@/services/time");
  const { sql } = require("drizzle-orm");

  await ensureSchemaMigrated();
  const db = getDb();

  await db.execute(sql`
    TRUNCATE TABLE
      ${webhookEvents},
      ${reminders},
      ${payments},
      ${bookings},
      ${dateExceptions},
      ${weeklyHours},
      ${services},
      ${rateLimitBuckets},
      ${businessSettings}
    RESTART IDENTITY CASCADE
  `);

