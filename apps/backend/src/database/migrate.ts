import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { runner } from "node-pg-migrate";
import { Pool } from "pg";
import { PATHS } from "../config/env.js";
import { buildTlsConfig, resolveDatabaseConnectionString } from "./pool.js";

export interface RunMigrationsOptions {
  direction?: "up" | "down";
  useTestDb?: boolean;
  count?: number;
}

export async function runMigrations(options: RunMigrationsOptions = {}): Promise<number> {
  const direction = options.direction ?? "up";
  const useTestDb = options.useTestDb ?? process.env.NODE_ENV === "test";
  const connectionString = resolveDatabaseConnectionString(useTestDb);
  const targetLabel = useTestDb ? "TEST_DATABASE_URL" : "DATABASE_URL";

  if (!connectionString) {
    throw new Error(`[db:migrate] ${targetLabel} is not configured.`);
  }

  const migrationsDir = path.join(PATHS.repoRoot, "database", "migrations");
  const migrationFiles = fs
    .readdirSync(migrationsDir)
    .filter((file) => !file.startsWith(".") && (file.endsWith(".sql") || file.endsWith(".js") || file.endsWith(".ts")));

  if (migrationFiles.length === 0) {
    console.log("[db:migrate] No migration files found in database/migrations yet.");
    return 0;
  }

  const pool = new Pool({
    connectionString,
    ssl: buildTlsConfig(useTestDb),
    connectionTimeoutMillis: 5_000,
  });

  const client = await pool.connect();
  try {
    await client.query("CREATE SCHEMA IF NOT EXISTS fincore");
    const applied = await runner({
      dbClient: client,
      dir: migrationsDir,
      direction,
      count: options.count,
      schema: "fincore",
      migrationsTable: "pgmigrations",
      log: (msg) => console.log(`[db:migrate] ${msg}`),
    });
    console.log(`[db:migrate] Completed (${direction}): ${applied.length} migration(s) processed.`);
    return applied.length;
  } finally {
    client.release();
    await pool.end();
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const directionArg = process.argv[2] === "down" ? "down" : "up";
  const useTestDb = process.argv.includes("--test-db") || process.env.NODE_ENV === "test";
  runMigrations({ direction: directionArg, useTestDb }).catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[db:migrate] Failed: ${message}`);
    process.exit(1);
  });
}
