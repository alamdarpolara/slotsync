import { Pool } from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";

import { env } from "@/config/env";
import * as schema from "@/db/schema";

type Database = NodePgDatabase<typeof schema>;

// Derived from the installed version's transaction() signature rather than written out: the
// transaction type takes ExtractTablesWithRelations as its second argument and not the schema
// module, so spelling it out does not compile.
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

// What a query runs on: the pool, or a transaction its caller opened and wants the query inside. A
// query cannot tell the two apart and never needs to.
export type DbExecutor = Database | Transaction;

let pool: Pool | undefined;
let database: Database | undefined;

// Read inside the function: resolving env at module scope would make next build need a database URL.
export function getPool(): Pool {
  if (!pool) {
    pool = new Pool({ connectionString: env.DATABASE_URL });
  }

  return pool;
}

export function getDb(): Database {
  if (!database) {
    database = drizzle(getPool(), { schema });
  }

  return database;
}

export async function closeDb(): Promise<void> {
  const current = pool;
  pool = undefined;
  database = undefined;
  if (current) {
    await current.end();
  }
}
