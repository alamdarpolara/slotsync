import { existsSync } from "node:fs";
import path from "node:path";

import { DrizzleQueryError } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";

import { INDIA_REGION_CURRENCY } from "@/config/booking";
import { getDb, getPool } from "@/db";
import { logger } from "@/lib/logger";

// Dedicated session-level advisory lock key so concurrent Next.js requests never race DDL.
const AUTO_MIGRATE_ADVISORY_LOCK_KEY = 884_201;

// PostgreSQL SQLSTATEs for missing columns (42703) or missing relations (42P01) when code is ahead of DB.
const UNDEFINED_SCHEMA_SQLSTATES = new Set(["42703", "42P01"]);

