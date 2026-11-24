import { checkDatabaseReadiness, type DatabaseReadiness } from "@/db/preflight";

export type { DatabaseReadiness };

export async function checkApplicationHealth(): Promise<DatabaseReadiness> {
  return checkDatabaseReadiness();
}
