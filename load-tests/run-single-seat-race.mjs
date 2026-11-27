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

  const today = todayIn(STUDIO_TZ, new Date());
  const targetDate = addDays(today, 1);
  const targetWeekday = weekdayOf(targetDate);

  await db.insert(businessSettings).values({
    singleton: true,
    businessName: "SlotSync Concurrency Arena",
    businessTagline: "Single-seat race verification",
    timezone: STUDIO_TZ,
    paymentRegion: "india",
    slotIntervalMinutes: 60,
    holdMinutes: 15,
    defaultClockFormat: "12h",
    minBookingNoticeMinutes: 0,
    maxBookingHorizonDays: 90,
    showBookingInsights: true,
    showVisitorTimezoneToggle: true,
    emailRemindersEnabled: false,
    whatsappRemindersEnabled: false,
    studioClosed: false,
    studioClosureMessage: "",
    studioLocationText: "Concurrency Test Bench",
    bookingBannerText: "",
    contactEmail: "bench@slotsync.example",
    contactPhone: "+919876500000",
    cancellationPolicyText: "",
  });

  // Open ONLY 10:00–11:00 on targetWeekday -> exactly 1 single 60-minute seat exists.
  await db.insert(weeklyHours).values({
    weekday: targetWeekday,
    opens: "10:00",
    closes: "11:00",
  });

  const [service] = await db
    .insert(services)
    .values({
      name: "Single-Seat Flash Session",
      description: "Exactly one 60-minute seat available for race testing.",
      durationMinutes: 60,
      bufferMinutes: 0,
      price: 150000,
      currency: "INR",
      active: true,
    })
    .returning();

  await closeDb();

  return {
    serviceId: service.id,
    serviceName: service.name,
    targetDate,
  };
}

async function inspectBookingsAfterRace(serviceId) {
  require("../tests/support/load-typescript.cjs").install();
  const { closeDb, getDb } = require("@/db");
  const schema = require("@/db/schema");
  const { eq } = require("drizzle-orm");

  const db = getDb();
  const rows = await db
    .select()
    .from(schema.bookings)
    .where(eq(schema.bookings.serviceId, serviceId));
  await closeDb();

  const activeRows = rows.filter(
    (r) => r.status === "pending" || r.status === "confirmed",
  );

  return {
    totalRows: rows.length,
    activeRowsCount: activeRows.length,
    winner: activeRows[0] ?? null,
  };
}

function spawnWithNofile(command, args, options, nofileLimit) {
  if (process.platform === "win32") {
    return spawn(command, args, options);
  }
  const escaped = [command, ...args]
    .map((part) => `'${String(part).replaceAll("'", "'\\''")}'`)
    .join(" ");
  return spawn(
    "sh",
    ["-c", `ulimit -n ${nofileLimit} 2>/dev/null || true; exec ${escaped}`],
    options,
  );
}

async function waitForServerReady(baseUrl, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`, {
        signal: AbortSignal.timeout(1500),
      });
      if (res.ok) return;
    } catch {
      // Server still booting.
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/api/health`);
}

async function scrapeSingleSeatForm(baseUrl, serviceId, targetDate) {
  const bookPath = `/book?service=${encodeURIComponent(serviceId)}&date=${encodeURIComponent(targetDate)}`;
  const res = await fetch(`${baseUrl}${bookPath}`, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`GET ${bookPath} returned HTTP ${res.status}`);
  }
  const html = await res.text();
  const forms = html.match(/<form[^>]*>[\s\S]*?<\/form>/g) ?? [];
  const holdForms = forms.filter((f) => f.includes('name="holdToken"'));

  if (holdForms.length !== 1) {
    throw new Error(
      `Expected exactly 1 open seat form on ${bookPath}, found ${holdForms.length}.`,
    );
  }

  const form = holdForms[0];
  const actionMatch = form.match(/name="(\$ACTION_ID_[^"]+)"/);
  const startsAtMatch = form.match(/name="startsAt"\s+value="([^"]+)"/);

  if (!actionMatch || !startsAtMatch) {
    throw new Error(
      "Could not extract Next.js Server Action ID or startsAt from /book form.",
    );
  }

  return {
    bookPath,
    actionId: actionMatch[1],
    startsAt: startsAtMatch[1],
  };
}

function runK6Process({
  vus,
  baseUrl,
  bookPath,
  actionId,
  serviceId,
  targetDate,
  startsAt,
  summaryPath,
  nofileLimit,
}) {
  return new Promise((resolve) => {
    const scriptPath = path.join(__dirname, "k6-single-seat.js");
    let stderrAndStdout = "";

    const child = spawnWithNofile(
      "k6",
      [
        "run",
        "--compatibility-mode=base",
        "--summary-export",
        summaryPath,
        scriptPath,
      ],
      {
        cwd: ROOT,
        env: {
          ...process.env,
          VUS: String(vus),
          BASE_URL: baseUrl,
          BOOK_PATH: bookPath,
          ACTION_ID: actionId,
          SERVICE_ID: serviceId,
          TARGET_DATE: targetDate,
          STARTS_AT: startsAt,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
      nofileLimit,
    );

    child.stdout.on("data", (chunk) => {
      const text = chunk.toString();
      stderrAndStdout += text;
      process.stdout.write(text);
    });

    child.stderr.on("data", (chunk) => {
      const text = chunk.toString();
      stderrAndStdout += text;
      process.stderr.write(text);
    });

    child.on("close", (code, signal) => {
      resolve({ code: code ?? 1, signal, output: stderrAndStdout });
    });
  });
}

function isResourceExhaustionFailure(runResult) {
  if (runResult.signal === "SIGKILL" || runResult.code === 137) {
    return true;
  }
  return /too many open files|cannot assign requested address|out of memory|socket:|connection reset by peer|EOF/i.test(
    runResult.output,
  );
}

async function executeRaceAttempt(vus, serverEntry, nofileLimit) {
  const arena = await seedSingleSeatArena();
  const port = await findFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const tuneHook = path.join(__dirname, "tune-server.cjs");
  const summaryPath = path.join(
    os.tmpdir(),
    `slotsync-k6-summary-${process.pid}-${Date.now()}.json`,
  );

  const existingNodeOptions = process.env.NODE_OPTIONS ?? "";
  const serverProc = spawnWithNofile(
    process.execPath,
    [serverEntry],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        NODE_ENV: "production",
        HOSTNAME: "0.0.0.0",
        PORT: String(port),
        ENABLE_BACKGROUND_JOBS: "false",
        NODE_OPTIONS: `${existingNodeOptions} --require=${tuneHook}`.trim(),
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
    nofileLimit,
  );

  // Drain server streams to avoid pipe backpressure during 1k–10k bursts.
  let serverErrors = "";
  serverProc.stdout.on("data", () => {});
  serverProc.stderr.on("data", (chunk) => {
    if (serverErrors.length < 4000) {
      serverErrors += chunk.toString();
    }
  });

  try {
    await waitForServerReady(baseUrl);
    const formMeta = await scrapeSingleSeatForm(
      baseUrl,
      arena.serviceId,
      arena.targetDate,
    );

    console.log(
      `\n========================================================================`,
    );
    console.log(
      `  SlotSync k6 Single-Seat Race — ${vus.toLocaleString()} Concurrent Users`,
    );
    console.log(
      `========================================================================`,
    );
    console.log(`  Target URL    : ${baseUrl}${formMeta.bookPath}`);
    console.log(
      `  Single Seat   : ${arena.targetDate} @ 10:00 IST (${formMeta.startsAt})`,
    );
    console.log(`  Open FD Limit : ${nofileLimit.toLocaleString()}`);
    console.log(
      `========================================================================\n`,
    );

    const k6Result = await runK6Process({
      vus,
      baseUrl,
      bookPath: formMeta.bookPath,
      actionId: formMeta.actionId,
      serviceId: arena.serviceId,
      targetDate: arena.targetDate,
      startsAt: formMeta.startsAt,
      summaryPath,
      nofileLimit,
    });

    const summary = existsSync(summaryPath)
      ? JSON.parse(readFileSync(summaryPath, "utf8"))
      : null;

    const dbCheck = await inspectBookingsAfterRace(arena.serviceId);

    return {
      vus,
      arena,
      formMeta,
      k6Result,
      summary,
      dbCheck,
      serverErrors,
    };
  } finally {
    serverProc.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 150));
    if (!serverProc.killed) {
      serverProc.kill("SIGKILL");
    }
    rmSync(summaryPath, { force: true });
  }
}

function readMetricCount(summary, name) {
  const metric = summary?.metrics?.[name];
  if (!metric) return null;
  if (typeof metric.count === "number") return metric.count;
  if (typeof metric.values?.count === "number") return metric.values.count;
  return null;
}

function readTrendStat(summary, name, stat) {
  const metric = summary?.metrics?.[name];
  if (!metric) return null;
  if (typeof metric[stat] === "number") return metric[stat];
  if (typeof metric.values?.[stat] === "number") return metric.values[stat];
  return null;
}

function formatMs(val) {
  return typeof val === "number" ? `${val.toFixed(1)} ms` : "n/a";
}

async function main() {
  const k6Version = verifyK6Installed();
  const requestedVus = parseRequestedVus();
  const hardNofile = readHardNofileLimit();
  const nofileLimit = Math.min(hardNofile, TARGET_NOFILE);
  const availableRamMb = readAvailableMemoryMb();

  console.log(`[env] ${k6Version}`);
  console.log(
    `[env] Available RAM: ${availableRamMb.toLocaleString()} MB | Max Open FDs: ${nofileLimit.toLocaleString()}`,
  );

  let effectiveVus = requestedVus;
  if (requestedVus >= HIGH_CONCURRENCY_THRESHOLD) {
    if (availableRamMb < MIN_AVAILABLE_RAM_MB_FOR_10K) {
      console.log(
        `[auto-scale] ${requestedVus.toLocaleString()} VUs requires >= ${MIN_AVAILABLE_RAM_MB_FOR_10K} MB free RAM (found ${availableRamMb} MB). Falling back to ${FALLBACK_VUS.toLocaleString()} concurrent users.`,
      );
      effectiveVus = FALLBACK_VUS;
    } else if (nofileLimit < MIN_HARD_NOFILE_FOR_10K) {
      console.log(
        `[auto-scale] ${requestedVus.toLocaleString()} VUs requires ulimit -Hn >= ${MIN_HARD_NOFILE_FOR_10K} (found ${nofileLimit}). Falling back to ${FALLBACK_VUS.toLocaleString()} concurrent users.`,
      );
      effectiveVus = FALLBACK_VUS;
    }
  }

  const serverEntry = ensureStandaloneBuild();
  let outcome = await executeRaceAttempt(
    effectiveVus,
    serverEntry,
    nofileLimit,
  );

  if (
    outcome.k6Result.code !== 0 &&
    effectiveVus > FALLBACK_VUS &&
    isResourceExhaustionFailure(outcome.k6Result)
  ) {
    console.log(
      `\n[auto-scale] Host hit local OS socket/memory limits at ${effectiveVus.toLocaleString()} VUs. Automatically re-running at ${FALLBACK_VUS.toLocaleString()} concurrent users...\n`,
    );
    effectiveVus = FALLBACK_VUS;
    outcome = await executeRaceAttempt(effectiveVus, serverEntry, nofileLimit);
  }

  const wonCount = readMetricCount(outcome.summary, "seat_won_total") ?? 0;
  const rejectedCount =
    readMetricCount(outcome.summary, "seat_rejected_just_taken_total") ?? 0;
  const unexpectedCount =
    readMetricCount(outcome.summary, "unexpected_response_total") ?? 0;
  const medMs = readTrendStat(
    outcome.summary,
    "booking_attempt_duration_ms",
    "med",
  );
  const p95Ms = readTrendStat(
    outcome.summary,
    "booking_attempt_duration_ms",
    "p(95)",
  );
  const maxMs = readTrendStat(
    outcome.summary,
    "booking_attempt_duration_ms",
    "max",
  );

  const dbCheck = outcome.dbCheck;
  const doubleBookings = Math.max(0, dbCheck.activeRowsCount - 1);

  console.log(
    `\n========================================================================`,
  );
  console.log(`  SINGLE-SEAT RACE FINAL VERDICT (k6 + PostgreSQL Proof)`);
  console.log(
    `========================================================================`,
  );
  console.log(`  Concurrent Users Tested    : ${outcome.vus.toLocaleString()}`);
  console.log(`  k6 Winner Redirects (303)  : ${wonCount}`);
  console.log(
    `  k6 Clean Refusals (303)    : ${rejectedCount.toLocaleString()} (notice=just_taken)`,
  );
  console.log(`  k6 Unexpected Responses    : ${unexpectedCount}`);
  console.log(`  PostgreSQL Active Bookings : ${dbCheck.activeRowsCount}`);
  console.log(`  Double-Bookings in DB      : ${doubleBookings}`);
  console.log(
    `  Winning Hold ID            : ${dbCheck.winner ? dbCheck.winner.id : "NONE"}`,
  );
  console.log(
    `  Booking POST Latency       : median ${formatMs(medMs)} | p95 ${formatMs(p95Ms)} | max ${formatMs(maxMs)}`,
  );
  console.log(
    `========================================================================\n`,
  );

  if (
    outcome.k6Result.code !== 0 ||
    wonCount !== 1 ||
    rejectedCount !== outcome.vus - 1 ||
    unexpectedCount !== 0 ||
    dbCheck.activeRowsCount !== 1 ||
    dbCheck.totalRows !== 1
  ) {
    if (outcome.serverErrors) {
      console.error("[server stderr]\n" + outcome.serverErrors);
    }
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(
    `[test:k6 failed] ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
});
