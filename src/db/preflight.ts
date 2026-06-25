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

