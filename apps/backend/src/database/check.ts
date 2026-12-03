import { Pool } from "pg";
import { buildTlsConfig, resolveDatabaseConnectionString } from "./pool.js";

const useTestDb = process.argv.includes("--test-db") || process.env.NODE_ENV === "test";

async function main(): Promise<void> {
  const connectionString = resolveDatabaseConnectionString(useTestDb);
  const targetLabel = useTestDb ? "TEST_DATABASE_URL" : "DATABASE_URL";

  if (!connectionString) {
    console.error(`[db:check] ${targetLabel} is not configured. Add it to apps/backend/.env or root .env.`);
    process.exit(1);
  }

  const pool = new Pool({
    connectionString,
    ssl: buildTlsConfig(useTestDb),
    connectionTimeoutMillis: 5_000,
  });

  try {
    const startedAt = Date.now();
    const result = await pool.query<{ ok: number }>("SELECT 1 AS ok");
    const latencyMs = Date.now() - startedAt;
    console.log(`[db:check] Connected (${targetLabel}): SELECT 1 -> ${result.rows[0]?.ok} (${latencyMs} ms)`);
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[db:check] Failed: ${message}`);
  process.exit(1);
});
