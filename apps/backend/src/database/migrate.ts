import fs from "node:fs";
import path from "node:path";
import { runner } from "node-pg-migrate";
import { Pool } from "pg";
import { PATHS } from "../config/env.js";
import { buildTlsConfig, resolveDatabaseConnectionString } from "./pool.js";

const directionArg = process.argv[2] === "down" ? "down" : "up";
const useTestDb = process.argv.includes("--test-db") || process.env.NODE_ENV === "test";

async function main(): Promise<void> {
  const connectionString = resolveDatabaseConnectionString(useTestDb);
  const targetLabel = useTestDb ? "TEST_DATABASE_URL" : "DATABASE_URL";

  if (!connectionString) {
    console.error(`[db:migrate] ${targetLabel} is not configured.`);
    process.exit(1);
  }

  const migrationsDir = path.join(PATHS.repoRoot, "database", "migrations");
  const migrationFiles = fs
    .readdirSync(migrationsDir)
    .filter((file) => !file.startsWith(".") && (file.endsWith(".sql") || file.endsWith(".js") || file.endsWith(".ts")));

  if (migrationFiles.length === 0) {
    console.log("[db:migrate] No migration files found in database/migrations yet (Phase 00 setup).");
    return;
  }

  const pool = new Pool({
    connectionString,
    ssl: buildTlsConfig(useTestDb),
    connectionTimeoutMillis: 5_000,
  });

  const client = await pool.connect();
  try {
    const applied = await runner({
      dbClient: client,
      dir: migrationsDir,
      direction: directionArg,
      migrationsTable: "pgmigrations",
      log: (msg) => console.log(`[db:migrate] ${msg}`),
    });
    console.log(`[db:migrate] Completed (${directionArg}): ${applied.length} migration(s) processed.`);
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[db:migrate] Failed: ${message}`);
  process.exit(1);
});
