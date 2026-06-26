import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { Pool } from "pg";

import * as schema from "@/db/schema";

export type DatabaseReadiness =
  { ready: true } | { ready: false; sentence: string };

const MIGRATIONS_TABLE = "drizzle.__drizzle_migrations";
const CONNECTION_TIMEOUT_MILLISECONDS = 5_000;
const PROVISION_COMMAND = "npm run db:provision";
const MIGRATE_COMMAND = "npm run db:migrate";
const PROVISION_HINT = `Run ${PROVISION_COMMAND} to install PostgreSQL, recreate the database and apply every migration.`;

// Declared by the schema rather than listed here, so new tables and columns are picked up automatically.
function declaredTableDefinitions(): Array<{
  name: string;
  columns: string[];
}> {
  return Object.values(schema)
    .filter((value) => is(value, PgTable))
    .map((table) => {
      const config = getTableConfig(table);
      return {
        name: config.name,
        columns: config.columns.map((column) => column.name).sort(),
      };
    })
    .sort((left, right) => left.name.localeCompare(right.name));
}

// A connection error can quote the URL it was handed, and that URL carries the password.
function withoutCredentials(text: string): string {
  return text.replace(/:\/\/[^@/\s]+@/g, "://<credentials>@");
}

// A label for the target that names the host, port and database and nothing else.
function describeTarget(url: string): string {
  try {
    const parsed = new URL(url);
    const database = parsed.pathname.replace(/^\//, "");

    return `${parsed.hostname}:${parsed.port || "5432"}/${database || "?"}`;
  } catch {
    return "the configured database";
  }
}

// pg reports a refused connection as an AggregateError whose message is empty and whose cause lives
// in code, so a blank message falls through rather than reaching the reader.
function reasonOf(error: unknown): string {
  if (!(error instanceof Error)) {
    return withoutCredentials(String(error)).trim();
  }

  const message = error.message.trim();

  if (message !== "") {
    return withoutCredentials(message);
  }

  const code = (error as { code?: unknown }).code;

  if (typeof code === "string" && code !== "") {
    return code;
  }

  const nested = (error as { errors?: unknown }).errors;

  if (Array.isArray(nested) && nested.length > 0) {
    return nested
      .map(reasonOf)
      .filter((reason) => reason !== "")
      .join("; ");
  }

  return error.name;
}

// Read from the process rather than from the validated env, whose own error lists every missing
// variable at once — including the Clerk keys a database check has no opinion about.
export function describeConnectionProblem(): string | undefined {
  const url = process.env.DATABASE_URL;

  if (url === undefined || url.trim() === "") {
    return `DATABASE_URL is not set, so there is no database to check: copy .env.example to .env and fill in every value, then run ${PROVISION_COMMAND}.`;
  }

  return undefined;
}

// One sentence naming the fix, so a missing or unmigrated database does not become a failure per
// test case. Connects with pg directly: the pool the app uses is lazy, so it cannot answer this.
export async function checkDatabaseReadiness(): Promise<DatabaseReadiness> {
  const problem = describeConnectionProblem();

  if (problem !== undefined) {
    return { ready: false, sentence: problem };
  }

  const url = process.env.DATABASE_URL as string;
  const target = describeTarget(url);
  let pool: Pool;

  try {
    pool = new Pool({
      connectionString: url,
      connectionTimeoutMillis: CONNECTION_TIMEOUT_MILLISECONDS,
      max: 1,
    });
  } catch (error) {
    return {
      ready: false,
      sentence: `DATABASE_URL cannot be used to connect: ${reasonOf(error)}. ${PROVISION_HINT}`,
    };
  }

  try {
    const migrations = await pool.query<{ found: string | null }>(
      "select to_regclass($1) as found",
      [MIGRATIONS_TABLE],
    );
    const [migrationRow] = migrations.rows;

    if (migrationRow === undefined || migrationRow.found === null) {
      return {
        ready: false,
        sentence: `The database at ${target} has no migrations applied. ${PROVISION_HINT}`,
      };
    }

    const present = await pool.query<{ table_name: string }>(
      "select table_name from information_schema.tables where table_schema = 'public'",
    );
    const found = new Set(present.rows.map((row) => row.table_name));
    const definitions = declaredTableDefinitions();
    const expected = definitions.map((definition) => definition.name);
    const missing = expected.filter((table) => !found.has(table));

    if (missing.length > 0) {
      return {
        ready: false,
        sentence: `The database at ${target} is missing ${missing.length} of ${expected.length} tables: ${missing.join(", ")}. ${PROVISION_HINT}`,
      };
    }

    const presentColumns = await pool.query<{
      table_name: string;
      column_name: string;
    }>(
      "select table_name, column_name from information_schema.columns where table_schema = 'public'",
    );
    const columnSet = new Set(
      presentColumns.rows.map((row) => `${row.table_name}.${row.column_name}`),
    );
    const missingColumns: string[] = [];

    for (const definition of definitions) {
      for (const column of definition.columns) {
        const qualified = `${definition.name}.${column}`;
        if (!columnSet.has(qualified)) {
          missingColumns.push(qualified);
        }
      }
    }

    if (missingColumns.length > 0) {
      const sample =
        missingColumns.length <= 5
          ? missingColumns.join(", ")
          : `${missingColumns.slice(0, 5).join(", ")}, and ${missingColumns.length - 5} more`;

      return {
        ready: false,
        sentence: `The database at ${target} is missing ${missingColumns.length} schema ${missingColumns.length === 1 ? "column" : "columns"} (${sample}). Run ${MIGRATE_COMMAND} to apply pending migrations.`,
      };
    }

    return { ready: true };
  } catch (error) {
    return {
      ready: false,
      sentence: `Cannot reach the database at ${target}: ${reasonOf(error)}. ${PROVISION_HINT}`,
    };
  } finally {
    await pool.end();
  }
}
