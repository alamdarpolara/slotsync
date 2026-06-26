import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, "..");

const POSTGRES_SCHEME = /^postgres(ql)?:\/\//i;
const PLACEHOLDER_HOST = /\/\/USER:PASSWORD@HOST(?::|\/|$)/i;

async function main() {
  const rawUrl = process.env.DATABASE_URL;
  if (
    typeof rawUrl !== "string" ||
    rawUrl.trim() === "" ||
    !POSTGRES_SCHEME.test(rawUrl) ||
    rawUrl.includes("YOUR_") ||
    PLACEHOLDER_HOST.test(rawUrl)
  ) {
    return;
  }

  const migrationsFolder = path.join(ROOT, "drizzle");
  if (!existsSync(path.join(migrationsFolder, "meta", "_journal.json"))) {
    return;
  }

  const { Pool } = require("pg");
  const { drizzle } = require("drizzle-orm/node-postgres");
  const { migrate } = require("drizzle-orm/node-postgres/migrator");

  const pool = new Pool({
    connectionString: rawUrl,
    connectionTimeoutMillis: 3_000,
    max: 1,
  });

  try {
    await migrate(drizzle(pool), { migrationsFolder });
  } catch (error) {
    const code = error && typeof error === "object" ? error.code : undefined;
    // Non-fatal during `predev`: if PostgreSQL is offline or drifted from an earlier `db:push`,
    // `src/db/auto-migrate.ts` reconciles on first query once PostgreSQL is reachable.
    process.stderr.write(
      `[slotsync] Pre-dev migration skipped (${code ?? "unreachable"}); runtime auto-migration remains active.\n`,
    );
  } finally {
    await pool.end().catch(() => undefined);
  }
}

main().catch(() => undefined);
