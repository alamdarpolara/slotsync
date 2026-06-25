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

