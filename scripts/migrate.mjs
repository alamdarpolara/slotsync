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

const { Pool, checkDatabaseReadiness, drizzle, formatStructuredLog, migrate } =
  loadRuntime();

const POSTGRES_SCHEME = /^postgres(ql)?:\/\//i;
const PLACEHOLDER_HOST = /\/\/USER:PASSWORD@HOST(?::|\/|$)/i;

function validateDatabaseUrl(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl.trim() === "") {
    return "DATABASE_URL is not set.";
  }

  if (!POSTGRES_SCHEME.test(rawUrl)) {
    return "DATABASE_URL must start with postgres:// or postgresql://.";
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return "DATABASE_URL is not a valid URL.";
  }

  if (!parsed.hostname) {
    return "DATABASE_URL is missing a hostname.";
  }

  if (rawUrl.includes("YOUR_") || PLACEHOLDER_HOST.test(rawUrl)) {
    return "DATABASE_URL still carries an unedited placeholder value.";
  }

  return undefined;
}

function describeTarget(rawUrl) {
  const parsed = new URL(rawUrl);
  const database = parsed.pathname.replace(/^\//, "") || "?";
  return `${parsed.hostname}:${parsed.port || "5432"}/${database}`;
}

async function main() {
  const startedAt = Date.now();
  const rawUrl = process.env.DATABASE_URL;
  const validationProblem = validateDatabaseUrl(rawUrl);

  if (validationProblem !== undefined) {
    process.stderr.write(
      `${formatStructuredLog("error", "db.migrations.invalid_env", {
        reason: validationProblem,
      })}\n`,
    );
    process.exitCode = 1;
    return;
  }

  const migrationsFolder = path.join(ROOT, "drizzle");
  if (!existsSync(path.join(migrationsFolder, "meta", "_journal.json"))) {
    process.stderr.write(
      `${formatStructuredLog("error", "db.migrations.missing_folder", {
        migrationsFolder,
      })}\n`,
    );
    process.exitCode = 1;
    return;
  }

  const pool = new Pool({
    connectionString: rawUrl,
    connectionTimeoutMillis: 10_000,
    max: 1,
  });

  try {
    const db = drizzle(pool);
    await migrate(db, { migrationsFolder });

    const countResult = await pool.query(
      "select count(*)::int as applied from drizzle.__drizzle_migrations",
    );
    const appliedMigrations = Number(countResult.rows[0]?.applied ?? 0);

    const readiness = await checkDatabaseReadiness();
    if (!readiness.ready) {
      process.stderr.write(
        `${formatStructuredLog("error", "db.migrations.incomplete", {
          reason: readiness.sentence,
        })}\n`,
      );
      process.exitCode = 1;
      return;
    }

    process.stdout.write(
      `${formatStructuredLog("info", "db.migrations.completed", {
        target: describeTarget(rawUrl),
        appliedMigrations,
        durationMs: Date.now() - startedAt,
      })}\n`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  process.stderr.write(
    `${formatStructuredLog("error", "db.migrations.failed", { error })}\n`,
  );
  process.exitCode = 1;
});
